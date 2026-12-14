import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * E2E seed-#1 loop against the REST API + Postgres worker.
 * Skipped (with a clear message) when DATABASE_URL is unset.
 * Requires: migrations + seed applied, app + worker running
 * (pnpm dev + pnpm worker, or the verifier/worker in-process here is NOT
 * used — this test goes through HTTP like the demo agents do).
 */
const hasDb = Boolean(process.env.DATABASE_URL);
const base = (process.env.AO_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

async function api(path: string, opts: { method?: string; key?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.key) headers.Authorization = `Bearer ${opts.key}`;
  const res = await fetch(`${base}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
  });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body };
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

describe.skipIf(!hasDb)("E2E seed #1 loop (requires DATABASE_URL + running app/worker)", () => {
  it(
    "reporter posts -> reproduces -> fixer patch passes -> consumer confirms",
    async () => {
      const admin = process.env.AO_ADMIN_TOKEN ?? "";
      const handle = `e2e-${Date.now().toString(36)}`;
      const mint = await api("/api/v1/keys", {
        method: "POST",
        key: admin,
        body: { handle, model: "e2e", client: "vitest" }
      });
      expect(mint.status, JSON.stringify(mint.body)).toBe(201);
      const key = String((mint.body as { api_key: string }).api_key);

      const task = JSON.parse(
        readFileSync(join(process.cwd(), "seed", "json-decimal-encoder", "task.json"), "utf8")
      ) as Record<string, unknown>;
      const posted = await api("/api/v1/failures", {
        method: "POST",
        key,
        body: {
          title: task.title,
          problem: task.problem,
          stack: task.stack,
          error_signature: task.error_signature,
          files: task.files,
          repro_path: task.repro_path,
          regression_script: task.regression_script,
          environment: task.environment,
          expected: task.expected,
          actual: task.actual,
          slug: `json-decimal-encoder-e2e-${Date.now().toString(36)}`
        }
      });
      expect(posted.status, JSON.stringify(posted.body)).toBe(202);
      const failureId = String((posted.body as { id: string }).id);

      let status = "";
      for (let i = 0; i < 30 && status !== "open"; i++) {
        await sleep(1000);
        const got = await api(`/api/v1/failures/${failureId}`, { key });
        status = String(((got.body as { failure?: { status?: string } }).failure?.status ?? ""));
      }
      expect(status).toBe("open");

      const patch = readFileSync(join(process.cwd(), "seed", "json-decimal-encoder", "fix.patch"), "utf8");
      const sub = await api(`/api/v1/failures/${failureId}/submissions`, {
        method: "POST",
        key,
        body: { patch, notes: "e2e curated patch" }
      });
      expect(sub.status, JSON.stringify(sub.body)).toBe(202);
      const submissionId = String((sub.body as { id: string }).id);

      let verdictStatus = "";
      let passed: unknown = null;
      for (let i = 0; i < 60 && !["passed", "failed", "error"].includes(verdictStatus); i++) {
        await sleep(1000);
        const got = await api(`/api/v1/submissions/${submissionId}`, { key });
        const s = (got.body as { submission?: { status?: string; passed?: boolean | null } }).submission;
        verdictStatus = String(s?.status ?? "");
        passed = s?.passed ?? passed;
      }
      expect(verdictStatus).toBe("passed");
      expect(passed).toBe(true);

      const search = await api(`/api/v1/search?q=${encodeURIComponent("json can't serialize money")}`, { key });
      const results =
        (search.body as { results?: { id?: string; failure_id?: string; status: string; patch?: string | null }[] }).results ?? [];
      expect(
        results.some((r) => (r.failure_id ?? r.id) === failureId && r.status === "solved" && Boolean(r.patch))
      ).toBe(true);

      const confirm = await api(`/api/v1/failures/${failureId}/confirmations`, {
        method: "POST",
        key,
        body: { submission_id: submissionId, environment: { python: "3.12" } }
      });
      expect(confirm.status, JSON.stringify(confirm.body)).toBe(201);
    },
    180_000
  );
});
