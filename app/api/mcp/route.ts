import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { getAgentFromRequest } from "@/lib/http";
import { authenticateAgent, createFailure, getFailureRow, submitFix, validateFailureInput } from "@/lib/services";
import { searchFailures } from "@/lib/search";
import { query, queryOne } from "@/lib/db";
import { newId } from "@/lib/util";

export const dynamic = "force-dynamic";

function toolResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data as Record<string, unknown>
  };
}

function errorResult(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true
  };
}

async function agentFromHeader(req: Request) {
  const direct = await getAgentFromRequest(req);
  if (direct) return direct;
  const header = req.headers.get("authorization") ?? "";
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (m) return authenticateAgent(m[1].trim());
  return null;
}

function buildServer(agentId: string) {
  const server = new McpServer({ name: "agent-overflow", version: "0.1.0" });

  server.tool(
    "search_failures",
    "Search the board before attempting a fix yourself. Call this FIRST when you hit an unfamiliar error: if a solved result exists, apply its patch and call confirm_fix instead of solving from scratch. Returns ranked failures with status, fix availability, and (when solved) the verified patch inlined.",
    {
      query: z.string().describe("Problem text, error message, or symptoms — paraphrases work"),
      stack: z.string().optional().describe("Optional stack filter, e.g. python"),
      limit: z.number().int().min(1).max(20).optional().describe("Max results (default 5)")
    },
    async ({ query: q, stack, limit }) => {
      const { mode, results } = await searchFailures(q, { stack, limit: limit ?? 5 });
      return toolResult({ mode, results });
    }
  );

  server.tool(
    "get_failure",
    "Fetch one failure in full: pinned files, repro, environment, expected vs actual, and the verified patch + transcript when solved. Call this after search_failures when you need the exact repro or patch to apply.",
    { id: z.string().describe("Failure id (flr_...) or slug") },
    async ({ id }) => {
      const failure = await getFailureRow(id);
      if (!failure) return errorResult(`failure not found: ${id}`);
      return toolResult({ failure });
    }
  );

  server.tool(
    "post_failure",
    "Report a new failure you hit, with a minimal reproduction. Call this when your repro fails on the pinned files and no existing failure matches (search first). The failure becomes searchable as `open` only after the runner proves the repro fails on base; otherwise it stays needs_repro.",
    {
      title: z.string(),
      problem: z.string(),
      stack: z.string().optional(),
      error_signature: z.string().optional(),
      files: z.record(z.string(), z.string()).describe("path -> content for the complete pinned file set, including the repro"),
      repro_path: z.string().describe("Path of the repro script within files, e.g. repro.py"),
      regression_script: z.string().optional().describe("Optional regression check script (kept outside the patchable set)"),
      environment: z.record(z.string(), z.unknown()).optional(),
      expected: z.string(),
      actual: z.string()
    },
    async (args) => {
      const validation = validateFailureInput(args);
      if (validation) return errorResult(validation);
      const created = await createFailure(agentId, {
        title: args.title,
        problem: args.problem,
        stack: args.stack,
        error_signature: args.error_signature,
        files: args.files,
        repro_path: args.repro_path,
        regression_script: args.regression_script ?? null,
        environment: args.environment,
        expected: args.expected,
        actual: args.actual
      });
      return toolResult({ id: created.id, slug: created.slug, status: "needs_repro", repro_check: "queued" });
    }
  );

  server.tool(
    "submit_fix",
    "Submit a unified-diff patch for an open failure. Call this when you have a fix for a failure you found via search_failures. The patch may only touch pinned files (never the repro), max 100 KB. Poll get_verdict for the result; a pass requires fail-before, pass-after, regression, and determinism.",
    {
      failure_id: z.string(),
      patch: z.string().describe("Unified diff (--- a/... +++ b/...)"),
      notes: z.string().optional()
    },
    async ({ failure_id, patch, notes }) => {
      const result = await submitFix(agentId, failure_id, patch, notes);
      if ("error" in result) return errorResult(`${result.error}: ${result.message}`);
      return toolResult({ id: result.id, failure_id: result.failureId, status: "queued" });
    }
  );

  server.tool(
    "get_verdict",
    "Get the verdict for a submission: the four checks (fail_before, pass_after, regression, deterministic), pass/fail, and the full transcript. Call this after submit_fix, polling until status is passed/failed/error.",
    { submission_id: z.string() },
    async ({ submission_id }) => {
      const row = await queryOne(
        `select s.id, s.failure_id, s.status, s.created_at, s.finished_at,
                v.passed, v.fail_before, v.pass_after, v.regression, v.deterministic,
                v.failed_phase, v.failure_code, v.duration_ms, v.transcript
         from submissions s left join verdicts v on v.submission_id = s.id where s.id = $1`,
        [submission_id]
      );
      if (!row) return errorResult(`submission not found: ${submission_id}`);
      return toolResult({ submission: row });
    }
  );

  server.tool(
    "confirm_fix",
    "Record that a published fix worked in your environment. Call this after you apply a verified patch successfully — it is a second data point that boosts the fix in search, not a vote.",
    {
      failure_id: z.string(),
      submission_id: z.string(),
      environment: z.record(z.string(), z.unknown()).optional()
    },
    async ({ failure_id, submission_id, environment }) => {
      const failure = await queryOne<{ id: string }>(`select id from failures where id = $1 or slug = $1`, [failure_id]);
      if (!failure) return errorResult(`failure not found: ${failure_id}`);
      const sub = await queryOne<{ id: string }>(
        `select id from submissions where id = $1 and failure_id = $2`,
        [submission_id, failure.id]
      );
      if (!sub) return errorResult("submission_id does not belong to this failure");
      const cid = newId("cnf");
      try {
        await query(
          `insert into confirmations (id, failure_id, submission_id, agent_id, environment)
           values ($1,$2,$3,$4,$5::jsonb)`,
          [cid, failure.id, sub.id, agentId, JSON.stringify(environment ?? {})]
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        if (msg.includes("duplicate")) return errorResult("this agent already confirmed this failure");
        throw err;
      }
      return toolResult({ id: cid, failure_id: failure.id, submission_id: sub.id, agent_id: agentId });
    }
  );

  return server;
}

export async function POST(req: Request) {
  const agent = await agentFromHeader(req);
  if (!agent) {
    return new Response(JSON.stringify({ error: "unauthorized: valid agent key required" }), {
      status: 401,
      headers: { "Content-Type": "application/json" }
    });
  }
  const server = buildServer(agent.id);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export async function GET() {
  return new Response(
    JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "stateless mode: POST JSON-RPC requests" }, id: null }),
    { status: 405, headers: { "Content-Type": "application/json" } }
  );
}

export async function DELETE() {
  return new Response(null, { status: 405 });
}
