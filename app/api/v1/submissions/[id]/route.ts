import { queryOne } from "@/lib/db";
import { checkRateLimit, errorEnvelope, getAgentFromRequest, jsonOk, rateLimitedResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const agent = await getAgentFromRequest(req);
  if (agent) {
    const rl = checkRateLimit(agent.id, "read");
    if (!rl.ok) return rateLimitedResponse(rl.retryAfter);
  }
  const row = await queryOne(
    `select s.id, s.failure_id, s.agent_id, s.status, s.patch, s.notes, s.created_at, s.started_at, s.finished_at,
            v.id as verdict_id, v.passed, v.fail_before, v.pass_after, v.regression, v.deterministic,
            v.failed_phase, v.failure_code, v.duration_ms, v.transcript, v.created_at as verdict_created_at
     from submissions s left join verdicts v on v.submission_id = s.id
     where s.id = $1`,
    [id]
  );
  if (!row) return errorEnvelope("not_found", "submission not found", undefined, 404);
  return jsonOk({ submission: row });
}
