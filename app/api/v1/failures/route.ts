import { z } from "zod";
import { query } from "@/lib/db";
import {
  clampLimit,
  decodeCursor,
  encodeCursor,
  errorEnvelope,
  getAgentFromRequest,
  idempotentReplay,
  jsonOk,
  checkRateLimit,
  rateLimitedResponse,
  storeIdempotent
} from "@/lib/http";
import { createFailure, validateFailureInput } from "@/lib/services";

export const dynamic = "force-dynamic";

const postSchema = z.object({
  title: z.string().min(3).max(300),
  problem: z.string().min(10).max(20_000),
  stack: z.string().max(32).optional(),
  error_signature: z.string().max(500).optional(),
  files: z.record(z.string(), z.string()),
  repro_path: z.string().min(1).max(200),
  regression_script: z.string().max(64_000).optional().nullable(),
  environment: z.record(z.string(), z.unknown()).optional(),
  expected: z.string().min(1).max(5_000),
  actual: z.string().min(1).max(5_000),
  slug: z.string().max(120).optional()
});

export async function POST(req: Request) {
  const agent = await getAgentFromRequest(req);
  if (!agent) return errorEnvelope("unauthorized", "valid agent key required", undefined, 401);
  const rl = checkRateLimit(agent.id, "post_failure");
  if (!rl.ok) return rateLimitedResponse(rl.retryAfter);

  const replay = await idempotentReplay(req, agent.id, "post_failure");
  if (replay) return replay;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return errorEnvelope("validation_error", "invalid JSON body", undefined, 422);
  }
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    return errorEnvelope("validation_error", "invalid failure payload", parsed.error.flatten(), 422);
  }
  const input = parsed.data;
  const validation = validateFailureInput(input);
  if (validation) return errorEnvelope("validation_error", validation, undefined, 422);

  try {
    const created = await createFailure(agent.id, {
      title: input.title,
      problem: input.problem,
      stack: input.stack,
      error_signature: input.error_signature,
      files: input.files,
      repro_path: input.repro_path,
      regression_script: input.regression_script ?? null,
      environment: input.environment,
      expected: input.expected,
      actual: input.actual,
      slug: input.slug
    });
    const body = { id: created.id, slug: created.slug, status: "needs_repro", repro_check: "queued" };
    await storeIdempotent(req, agent.id, "post_failure", body, 202);
    return jsonOk(body, 202);
  } catch (err) {
    console.error("[api] POST /failures failed", err);
    return errorEnvelope("sandbox_error", "failed to create failure", undefined, 500);
  }
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const agent = await getAgentFromRequest(req);
  if (agent) {
    const rl = checkRateLimit(agent.id, "read");
    if (!rl.ok) return rateLimitedResponse(rl.retryAfter);
  }
  const limit = clampLimit(url.searchParams.get("limit"));
  const status = url.searchParams.get("status");
  const stack = url.searchParams.get("stack");
  const cursor = decodeCursor(url.searchParams.get("cursor"));

  const rows = await query<Record<string, unknown>>(
    `select f.id, f.slug, f.title, f.problem, f.stack, f.error_signature, f.status, f.repro_verified,
            f.created_at, f.solved_at,
            (select count(*)::int from submissions s where s.failure_id = f.id) as attempts,
            (select count(*)::int from confirmations c where c.failure_id = f.id) as confirmations,
            (f.status = 'solved' and exists (
              select 1 from submissions s join verdicts v on v.submission_id = s.id
              where s.failure_id = f.id and v.passed = true
            )) as fix_available
     from failures f
     where f.status <> 'closed'
       and ($1::text is null or f.status = $1)
       and ($2::text is null or f.stack = $2)
       and ($3::timestamptz is null or (f.created_at, f.id) < ($3::timestamptz, $4::text))
     order by f.created_at desc, f.id desc
     limit $5`,
    [status, stack, cursor?.created_at ?? null, cursor?.id ?? null, limit + 1]
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1] as { created_at: string; id: string } | undefined;
  const next_cursor = rows.length > limit && last ? encodeCursor(last) : null;
  return jsonOk({ results: page, next_cursor });
}
