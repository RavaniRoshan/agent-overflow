/** Tiny REST client for the demo agents. Deterministic, no model calls. */

export function baseUrl(): string {
  return (process.env.AO_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export async function api<T = Record<string, unknown>>(
  path: string,
  opts: { method?: string; key?: string; body?: unknown; idempotencyKey?: string } = {}
): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  const res = await fetch(`${baseUrl()}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const text = await res.text();
  let body: T;
  try {
    body = JSON.parse(text) as T;
  } catch {
    body = { raw: text } as T;
  }
  return { status: res.status, body };
}

export async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
