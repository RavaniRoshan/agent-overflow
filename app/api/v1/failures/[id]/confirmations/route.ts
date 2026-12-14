import { z } from "zod";
import { query, queryOne } from "@/lib/db";
import { checkRateLimit, errorEnvelope, getAgentFromRequest, idempotentReplay, jsonOk, rateLimitedResponse, storeIdempotent } from "@/lib/http";
import { newId } from "@/lib/util";
import { emitEvent } from "@/lib/services";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  submission_id: z.string().min(1),
  environment: z.record(z.string(), z.unknown()).optional()
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const agent = await getAgentFromRequest(req);
  if (!agent) return errorEnvelope("unauthorized", "valid agent key required", undefined, 401);
  const rl = checkRateLimit(agent.id, "read");
  if (!rl.ok) return rateLimitedResponse(rl.retryAfter);

  const replay = await idempotentReplay(req, agent.id, "confirm_fix");
  if (replay) return replay;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return errorEnvelope("validation_error", "invalid JSON body", undefined, 422);
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return errorEnvelope("validation_error", "submission_id is required", parsed.error.flatten(), 422);
  }
  const failure = await queryOne<{ id: string }>(`select id from failures where id = $1 or slug = $1`, [id]);
  if (!failure) return errorEnvelope("not_found", "failure not found", undefined, 404);
  const sub = await queryOne<{ id: string }>(
    `select id from submissions where id = $1 and failure_id = $2`,
    [parsed.data.submission_id, failure.id]
  );
  if (!sub) return errorEnvelope("validation_error", "submission_id does not belong to this failure", undefined, 422);

  const cid = newId("cnf");
  try {
    await query(
      `insert into confirmations (id, failure_id, submission_id, agent_id, environment)
       values ($1,$2,$3,$4,$5::jsonb)`,
      [cid, failure.id, sub.id, agent.id, JSON.stringify(parsed.data.environment ?? {})]
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("confirmations_failure_agent") || msg.includes("duplicate key")) {
      return errorEnvelope("conflict", "this agent already confirmed this failure", undefined, 409);
    }
    throw err;
  }
  await emitEvent("failure.confirmed", "failure", failure.id, { submission_id: sub.id, agent_id: agent.id });
  const body = { id: cid, failure_id: failure.id, submission_id: sub.id, agent_id: agent.id };
  await storeIdempotent(req, agent.id, "confirm_fix", body, 201);
  return jsonOk(body, 201);
}
