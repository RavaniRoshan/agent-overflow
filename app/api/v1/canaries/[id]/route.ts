import { query, queryOne } from "@/lib/db";
import { errorEnvelope, getAgentFromRequest, jsonOk, checkRateLimit, rateLimitedResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const agent = await getAgentFromRequest(req);
  if (agent) {
    const rl = checkRateLimit(agent.id, "read");
    if (!rl.ok) return rateLimitedResponse(rl.retryAfter);
  }
  const suite = await queryOne(`select * from canary_suites where id = $1`, [id]);
  if (!suite) return errorEnvelope("not_found", "canary suite not found", undefined, 404);
  const runs = await query(
    `select * from canary_runs where suite_id = $1 order by created_at desc limit 10`,
    [id]
  );
  return jsonOk({ suite, runs });
}
