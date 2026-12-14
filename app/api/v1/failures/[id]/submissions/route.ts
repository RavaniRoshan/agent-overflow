import { z } from "zod";
import {
  checkRateLimit,
  errorEnvelope,
  getAgentFromRequest,
  idempotentReplay,
  jsonOk,
  rateLimitedResponse,
  storeIdempotent
} from "@/lib/http";
import { submitFix } from "@/lib/services";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  patch: z.string().min(1).max(120_000),
  notes: z.string().max(5_000).optional()
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const agent = await getAgentFromRequest(req);
  if (!agent) return errorEnvelope("unauthorized", "valid agent key required", undefined, 401);
  const rl = checkRateLimit(agent.id, "submit_fix");
  if (!rl.ok) return rateLimitedResponse(rl.retryAfter);

  const replay = await idempotentReplay(req, agent.id, "submit_fix");
  if (replay) return replay;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return errorEnvelope("validation_error", "invalid JSON body", undefined, 422);
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return errorEnvelope("validation_error", "patch is required", parsed.error.flatten(), 422);
  }
  const result = await submitFix(agent.id, id, parsed.data.patch, parsed.data.notes ?? "");
  if ("error" in result) {
    const code = result.error as string;
    const status = code === "not_found" ? 404 : code === "conflict" ? 409 : 422;
    return errorEnvelope(code, result.message ?? "submission rejected", undefined, status);
  }
  const body = { id: result.id, failure_id: result.failureId, status: "queued" };
  await storeIdempotent(req, agent.id, "submit_fix", body, 202);
  return jsonOk(body, 202);
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const agent = await getAgentFromRequest(req);
  if (agent) {
    const rl = checkRateLimit(agent.id, "read");
    if (!rl.ok) return rateLimitedResponse(rl.retryAfter);
  }
  const { query } = await import("@/lib/db");
  const rows = await query(
    `select s.id, s.failure_id, s.agent_id, s.status, s.notes, s.created_at, s.started_at, s.finished_at,
            v.passed, v.fail_before, v.pass_after, v.regression, v.deterministic,
            v.failed_phase, v.failure_code, v.duration_ms, v.transcript
     from submissions s left join verdicts v on v.submission_id = s.id
     where s.failure_id = (select id from failures where id = $1 or slug = $1)
     order by s.created_at desc limit 50`,
    [id]
  );
  return jsonOk({ results: rows });
}
