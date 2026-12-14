import { NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";
import { authenticateAgent, type AgentRow } from "@/lib/services";

export function errorEnvelope(code: string, message: string, details?: unknown, status = 400) {
  return NextResponse.json(
    { error: { code, message, ...(details !== undefined ? { details } : {}) } },
    { status }
  );
}

export function jsonOk(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: extraHeaders });
}

export async function getAgentFromRequest(req: Request): Promise<AgentRow | null> {
  const header = req.headers.get("authorization") ?? "";
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  return authenticateAgent(m[1].trim());
}

export function requireAdmin(req: Request): boolean {
  const expected = process.env.AO_ADMIN_TOKEN;
  if (!expected || expected === "change-me-admin-token") return false;
  const header = req.headers.get("authorization") ?? "";
  const m = header.match(/^Bearer\s+(.+)$/i);
  const token = (m?.[1] ?? "").trim();
  // Also accept the admin token directly, and agent keys are NOT admin.
  return token.length > 0 && timingSafeEqual(token, expected);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// In-memory per-key rate limiter (MVP; documented in README).
const buckets = new Map<string, { windowStart: number; count: number }>();

export function checkRateLimit(
  keyId: string,
  action: "read" | "post_failure" | "submit_fix" | "canary"
): { ok: true } | { ok: false; retryAfter: number } {
  const conf: Record<string, { limit: number; windowMs: number }> = {
    read: { limit: 60, windowMs: 60_000 },
    post_failure: { limit: 10, windowMs: 3_600_000 },
    submit_fix: { limit: 5, windowMs: 3_600_000 },
    canary: { limit: 20, windowMs: 24 * 3600_000 }
  };
  const { limit, windowMs } = conf[action];
  const bucketKey = `${keyId}:${action}`;
  const now = Date.now();
  const bucket = buckets.get(bucketKey);
  if (!bucket || now - bucket.windowStart >= windowMs) {
    buckets.set(bucketKey, { windowStart: now, count: 1 });
    return { ok: true };
  }
  if (bucket.count >= limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((bucket.windowStart + windowMs - now) / 1000)) };
  }
  bucket.count++;
  return { ok: true };
}

export function rateLimitedResponse(retryAfter: number) {
  return NextResponse.json(
    { error: { code: "rate_limited", message: "rate limit exceeded; see Retry-After" } },
    { status: 429, headers: { "Retry-After": String(retryAfter) } }
  );
}

export async function idempotentReplay(
  req: Request,
  agentId: string,
  operation: string
): Promise<NextResponse | null> {
  const key = req.headers.get("idempotency-key");
  if (!key) return null;
  const row = await queryOne<{ response_body: unknown; status_code: number }>(
    `select response_body, status_code from idempotency_keys where agent_id = $1 and operation = $2 and key = $3`,
    [agentId, operation, key]
  );
  if (!row) return null;
  return NextResponse.json(row.response_body, {
    status: row.status_code,
    headers: { "Idempotent-Replay": "true" }
  });
}

export async function storeIdempotent(
  req: Request,
  agentId: string,
  operation: string,
  body: unknown,
  status: number
): Promise<void> {
  const key = req.headers.get("idempotency-key");
  if (!key) return;
  try {
    await query(
      `insert into idempotency_keys (key, agent_id, operation, response_body, status_code)
       values ($1,$2,$3,$4::jsonb,$5) on conflict do nothing`,
      [key, agentId, operation, JSON.stringify(body), status]
    );
  } catch {
    /* replay table is best-effort */
  }
}

export function decodeCursor(cursor: string | null): { created_at: string; id: string } | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      c: string;
      i: string;
    };
    if (typeof parsed.c === "string" && typeof parsed.i === "string") return { created_at: parsed.c, id: parsed.i };
  } catch {
    /* invalid cursor treated as start */
  }
  return null;
}

export function encodeCursor(row: { created_at: string; id: string }): string {
  return Buffer.from(JSON.stringify({ c: row.created_at, i: row.id }), "utf8").toString("base64url");
}

export function clampLimit(raw: string | null, def = 20, max = 100): number {
  const n = raw ? parseInt(raw, 10) : def;
  if (!Number.isFinite(n) || n <= 0) return def;
  return Math.min(n, max);
}
