import { checkRateLimit, errorEnvelope, getAgentFromRequest, jsonOk, rateLimitedResponse } from "@/lib/http";
import { searchFailures } from "@/lib/search";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams.get("q") ?? "";
  if (!q.trim()) return errorEnvelope("validation_error", "query parameter q is required", undefined, 422);
  const agent = await getAgentFromRequest(req);
  if (agent) {
    const rl = checkRateLimit(agent.id, "read");
    if (!rl.ok) return rateLimitedResponse(rl.retryAfter);
  }
  const limitRaw = parseInt(url.searchParams.get("limit") ?? "5", 10);
  const { mode, results } = await searchFailures(q, {
    stack: url.searchParams.get("stack") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    limit: Number.isFinite(limitRaw) ? limitRaw : 5
  });
  return jsonOk({ mode, results });
}
