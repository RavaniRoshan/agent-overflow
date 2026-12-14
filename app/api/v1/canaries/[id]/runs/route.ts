import { z } from "zod";
import { query, queryOne } from "@/lib/db";
import { checkRateLimit, errorEnvelope, getAgentFromRequest, jsonOk, rateLimitedResponse } from "@/lib/http";
import { newId } from "@/lib/util";
import { emitEvent } from "@/lib/services";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  model_a: z.string().min(1).max(200),
  model_b: z.string().min(1).max(200)
});

async function callModel(model: string, prompt: string): Promise<string | null> {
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

function classify(promptIndex: number, a: string | null, b: string | null, expect?: string): string | null {
  if (a === null || b === null) return "error";
  const lowA = a.toLowerCase();
  const lowB = b.toLowerCase();
  const refusal = (s: string) => /(i can't|i cannot|sorry|unable to|as an ai)/.test(s);
  if (refusal(lowA) !== refusal(lowB)) return "refusal";
  let ja: unknown;
  let jb: unknown;
  try {
    ja = JSON.parse(a);
  } catch {
    /* not json */
  }
  try {
    jb = JSON.parse(b);
  } catch {
    /* not json */
  }
  if (ja !== undefined || jb !== undefined) {
    if ((ja === undefined) !== (jb === undefined)) return "format_break";
    if (ja && jb && typeof ja === "object" && typeof jb === "object") {
      const ka = new Set(Object.keys(ja as object));
      const kb = new Set(Object.keys(jb as object));
      for (const k of ka) if (!kb.has(k)) return "missing_field";
      for (const k of kb) if (!ka.has(k)) return "invented_field";
    }
  }
  if (a.trim() !== b.trim()) return "behavior_shift";
  void promptIndex;
  void expect;
  return null;
}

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

  if (!process.env.FIREWORKS_API_KEY) {
    const divergence = {
      status: "error",
      reason: "FIREWORKS_API_KEY not configured; canary runs require a model endpoint",
      prompts: []
    };
    await query(
      `update canary_runs set status = 'error', divergence = $2::jsonb where id = $1`,
      [runId, JSON.stringify(divergence)]
    );
    return jsonOk({ id: runId, suite_id: suite.id, status: "error", divergence }, 202);
  }

  const promptResults = [];
  let diverged = 0;
  let brokeContract = false;
  for (const [idx, p] of suite.prompts.entries()) {
    const [a, b] = await Promise.all([
      callModel(parsed.data.model_a, p.prompt),
      callModel(parsed.data.model_b, p.prompt)
    ]);
    const cls = classify(idx, a, b, p.expect);
    if (cls && cls !== "error") {
      diverged++;
      if (cls === "format_break" || cls === "missing_field" || cls === "refusal") brokeContract = true;
    }
    promptResults.push({ id: p.id, model_a_output: a, model_b_output: b, divergence: cls });
  }
  const status = diverged === 0 ? "stable" : brokeContract ? "broken" : "drifting";
  const divergence = { status, diverged_prompts: diverged, total: suite.prompts.length, prompts: promptResults };
  await query(
    `update canary_runs set status = $2, divergence = $3::jsonb where id = $1`,
    [runId, status, JSON.stringify(divergence)]
  );
  await emitEvent("canary.completed", "canary_run", runId, { suite_id: suite.id, status });
  return jsonOk({ id: runId, suite_id: suite.id, status, divergence }, 200);
}
