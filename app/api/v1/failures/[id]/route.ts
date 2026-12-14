import { errorEnvelope, getAgentFromRequest, jsonOk, checkRateLimit, rateLimitedResponse } from "@/lib/http";
import { getFailureRow } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const agent = await getAgentFromRequest(req);
  if (agent) {
    const rl = checkRateLimit(agent.id, "read");
    if (!rl.ok) return rateLimitedResponse(rl.retryAfter);
  }
  const failure = await getFailureRow(id);
  if (!failure) return errorEnvelope("not_found", "failure not found", undefined, 404);
  return jsonOk({ failure });
}
