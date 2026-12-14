import { z } from "zod";
import { query, queryOne } from "@/lib/db";
import { checkRateLimit, errorEnvelope, getAgentFromRequest, jsonOk, rateLimitedResponse } from "@/lib/http";
import { newId } from "@/lib/util";
import { emitEvent } from "@/lib/services";
import { classifyDivergence, fixtureResponses, summariseRun, type PromptResult } from "@/lib/canary";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  model_a: z.string().min(1).max(200),
  model_b: z.string().min(1).max(200)
});

async function callModel(model: string, prompt: string): Promise<string | null> {
  // Local fixture models never touch the network.
  const key = process.env.FIREWORKS_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.fireworks.ai/inference/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        temperature: 0,
        max_tokens: 512
      })
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return json.choices?.[0]?.message?.content ?? null;
  } catch {
    return null;
  }
}

const classify = (_idx: number, a: string | null, b: string | null, _expect?: string) =>
  classifyDivergence(a, b);

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const agent = await getAgentFromRequest(req);
  if (!agent) return errorEnvelope("unauthorized", "valid agent key required", undefined, 401);
  const rl = checkRateLimit(agent.id, "canary");
  if (!rl.ok) return rateLimitedResponse(rl.retryAfter);

  const suite = await queryOne<{ id: string; failure_id: string; prompts: { id: string; prompt: string; expect?: string }[] }>(
    `select id, failure_id, prompts from canary_suites where id = $1`,
    [id]
  );
  if (!suite) return errorEnvelope("not_found", "canary suite not found", undefined, 404);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return errorEnvelope("validation_error", "invalid JSON body", undefined, 422);
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return errorEnvelope("validation_error", "model_a and model_b are required", parsed.error.flatten(), 422);
  }

  const runId = newId("run");
  await query(
    `insert into canary_runs (id, suite_id, model_a, model_b, status) values ($1,$2,$3,$4,'running')`,
    [runId, suite.id, parsed.data.model_a, parsed.data.model_b]
  );

  const isFixtureRun =
    parsed.data.model_a.startsWith("fixture:") && parsed.data.model_b.startsWith("fixture:") &&
    !process.env.FIREWORKS_API_KEY;

  if (!process.env.FIREWORKS_API_KEY && !isFixtureRun) {
    const divergence = {
      status: "error",
      source: "live",
      reason:
        "FIREWORKS_API_KEY not configured; live canary runs require a model endpoint. " +
        "To exercise classification without a key, run with model_a/model_b prefixed `fixture:` (local deterministic stand-ins, labelled in the stored divergence).",
      prompts: []
    };
    await query(
      `update canary_runs set status = 'error', divergence = $2::jsonb where id = $1`,
      [runId, JSON.stringify(divergence)]
    );
    return jsonOk({ id: runId, suite_id: suite.id, status: "error", divergence }, 202);
  }

  let promptResults: PromptResult[] = [];
  if (isFixtureRun) {
    const slugRow = await queryOne<{ slug: string }>(
      `select slug from failures where id = $1`,
      [suite.failure_id]
    );
    const slug = slugRow?.slug ?? "";
    promptResults = suite.prompts.map((p) => {
      const fx = fixtureResponses(slug, p.id);
      const a = fx ? fx.a : p.expect ?? "";
      const b = fx ? fx.b : p.expect ?? "";
      return { id: p.id, model_a_output: a, model_b_output: b, divergence: classifyDivergence(a, b) };
    });
  } else {
    for (const [idx, p] of suite.prompts.entries()) {
      const [a, b] = await Promise.all([
        callModel(parsed.data.model_a, p.prompt),
        callModel(parsed.data.model_b, p.prompt)
      ]);
      promptResults.push({ id: p.id, model_a_output: a, model_b_output: b, divergence: classify(idx, a, b, p.expect) });
    }
  }
  const { status, diverged } = summariseRun(promptResults);
  const divergence = {
    status,
    source: isFixtureRun ? "local-fixtures" : "live",
    note: isFixtureRun
      ? "Local deterministic fixture responses (see lib/canary.ts) — NOT outputs of a real model. Proves the classifier pipeline only."
      : undefined,
    diverged_prompts: diverged,
    total: suite.prompts.length,
    prompts: promptResults
  };
  await query(
    `update canary_runs set status = $2, divergence = $3::jsonb where id = $1`,
    [runId, status, JSON.stringify(divergence)]
  );
  await emitEvent("canary.completed", "canary_run", runId, { suite_id: suite.id, status });
  return jsonOk({ id: runId, suite_id: suite.id, status, divergence }, 200);
}
