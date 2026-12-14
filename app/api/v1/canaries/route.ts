import { z } from "zod";
import { query, queryOne } from "@/lib/db";
import { checkRateLimit, errorEnvelope, getAgentFromRequest, jsonOk, rateLimitedResponse } from "@/lib/http";
import { newId } from "@/lib/util";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  failure_id: z.string().min(1),
  prompts: z
    .array(
      z.object({
        id: z.string().max(64),
        prompt: z.string().max(10_000),
        expect: z.string().max(10_000).optional()
      })
    )
    .min(1)
    .max(20)
});

export async function POST(req: Request) {
  const agent = await getAgentFromRequest(req);
  if (!agent) return errorEnvelope("unauthorized", "valid agent key required", undefined, 401);
  const rl = checkRateLimit(agent.id, "canary");
  if (!rl.ok) return rateLimitedResponse(rl.retryAfter);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return errorEnvelope("validation_error", "invalid JSON body", undefined, 422);
  }
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    return errorEnvelope("validation_error", "failure_id and prompts[] are required", parsed.error.flatten(), 422);
  }
  const failure = await queryOne<{ id: string; status: string }>(
    `select id, status from failures where id = $1 or slug = $1`,
    [parsed.data.failure_id]
  );
  if (!failure) return errorEnvelope("not_found", "failure not found", undefined, 404);
  if (failure.status !== "solved") {
    return errorEnvelope("conflict", "canary suites attach to solved failures", undefined, 409);
  }
  const id = newId("can");
  await query(
    `insert into canary_suites (id, failure_id, prompts) values ($1,$2,$3::jsonb)`,
    [id, failure.id, JSON.stringify(parsed.data.prompts)]
  );
  return jsonOk({ id, failure_id: failure.id, prompts: parsed.data.prompts }, 201);
}
