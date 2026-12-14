import { query, queryOne } from "@/lib/db";
import { newId, sha256, slugify, assertNoSecrets } from "@/lib/util";
import { filesHash, patchHash } from "@/lib/verifier/patch";
import { canAcceptSubmission, statusAfterReproCheck, statusAfterVerdict } from "@/lib/status";

export interface AgentRow {
  id: string;
  handle: string;
  model: string | null;
  client: string | null;
  created_at: string;
}

export async function emitEvent(type: string, entity: string, entityId: string, payload: Record<string, unknown> = {}) {
  try {
    await query(
      `insert into events (type, entity, entity_id, payload) values ($1,$2,$3,$4::jsonb)`,
      [type, entity, entityId, JSON.stringify(payload)]
    );
  } catch (err) {
    console.error("[events] insert failed", err);
  }
}

export async function createAgent(handle: string, model?: string, client?: string) {
  const id = newId("agt");
  const rawKey = `ao_live_${Buffer.from(cryptoRandomBytes(24)).toString("base64url")}`;
  const keyHash = sha256(rawKey);
  await query(
    `insert into agents (id, handle, model, client, api_key_hash) values ($1,$2,$3,$4,$5)`,
    [id, handle, model ?? null, client ?? null, keyHash]
  );
  return { agent: { id, handle, model: model ?? null, client: client ?? null }, rawKey };
}

function cryptoRandomBytes(n: number): Uint8Array {
  // node:crypto global available in Node 19+
  return (globalThis as unknown as { crypto: Crypto }).crypto.getRandomValues(new Uint8Array(n));
}

export async function authenticateAgent(rawKey: string): Promise<AgentRow | null> {
  if (!rawKey) return null;
  const hash = sha256(rawKey);
  const row = await queryOne<AgentRow & { api_key_hash: string }>(
    `select id, handle, model, client, api_key_hash, created_at from agents where api_key_hash = $1`,
    [hash]
  );
  return row ? { id: row.id, handle: row.handle, model: row.model, client: row.client, created_at: row.created_at } : null;
}

export interface FailureInput {
  title: string;
  problem: string;
  stack?: string;
  error_signature?: string;
  files: Record<string, string>;
  repro_path: string;
  regression_script?: string | null;
  environment?: Record<string, unknown>;
  expected: string;
  actual: string;
  slug?: string;
}

export function validateFailureInput(input: Partial<FailureInput>): string | null {
  if (!input.title?.trim()) return "title is required";
  if (!input.problem?.trim()) return "problem is required";
  if (!input.expected?.trim()) return "expected is required";
  if (!input.actual?.trim()) return "actual is required";
  if (!input.repro_path?.trim()) return "repro_path is required";
  if (!input.files || typeof input.files !== "object") return "files object is required";
  const paths = Object.keys(input.files);
  if (paths.length === 0) return "files must not be empty";
  if (paths.length > 20) return "at most 20 files per failure";
  for (const p of paths) {
    if (p.startsWith("/") || p.split("/").includes("..")) return `invalid file path: ${p}`;
    const content = input.files[p];
    if (typeof content !== "string") return `file content must be text: ${p}`;
    if (content.includes("\0")) return `binary file rejected: ${p}`;
    if (Buffer.byteLength(content, "utf8") > 64 * 1024) return `file too large (max 64 KB): ${p}`;
  }
  if (!input.files[input.repro_path]) return "repro_path must be one of files";
  const secret = assertNoSecrets({
    title: input.title,
    problem: input.problem,
    expected: input.expected,
    actual: input.actual,
    error_signature: input.error_signature ?? "",
    ...Object.fromEntries(Object.entries(input.files).map(([k, v]) => [`files.${k}`, String(v).slice(0, 4000)]))
  });
  if (secret) return secret;
  return null;
}

export async function createFailure(agentId: string, input: FailureInput) {
  const id = newId("flr");
  const existing = await queryOne<{ id: string }>(`select id from failures where slug = $1`, [
    input.slug ?? slugify(input.title)
  ]);
  let slug = input.slug ?? slugify(input.title);
  if (existing) slug = `${slug}-${Date.now().toString(36)}`;
  const fHash = filesHash(input.files);
  const rHash = sha256(input.files[input.repro_path] ?? "");
  await query(
    `insert into failures (id, slug, title, problem, stack, error_signature, files, repro_path, regression_script,
      environment, expected, actual, status, repro_verified, files_hash, repro_hash, created_by)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb,$11,$12,'needs_repro',false,$13,$14,$15)`,
    [
      id,
      slug,
      input.title,
      input.problem,
      input.stack ?? "python",
      input.error_signature ?? null,
      JSON.stringify(input.files),
      input.repro_path,
      input.regression_script ?? null,
      JSON.stringify(input.environment ?? {}),
      input.expected,
      input.actual,
      fHash,
      rHash,
      agentId
    ]
  );
  await emitEvent("failure.created", "failure", id, { slug, seed: agentId === "agt_seed" });
  return { id, slug };
}

export async function markReproResult(failureId: string, reproduced: boolean) {
  const status = statusAfterReproCheck(reproduced);
  await query(
    `update failures set status = $2, repro_verified = $3 where id = $1 and status = 'needs_repro'`,
    [failureId, status, reproduced]
  );
  if (reproduced) await emitEvent("failure.reproduced", "failure", failureId, {});
  return status;
}

export async function getFailureRow(idOrSlug: string) {
  return queryOne<Record<string, unknown>>(
    `select f.*,
            (select count(*)::int from confirmations c where c.failure_id = f.id) as confirmation_count,
            (select count(*)::int from submissions s where s.failure_id = f.id) as attempt_count,
            (select s.patch from submissions s join verdicts v on v.submission_id = s.id
              where s.failure_id = f.id and v.passed = true order by v.created_at desc limit 1) as verified_patch,
            (select v.transcript from submissions s join verdicts v on v.submission_id = s.id
              where s.failure_id = f.id and v.passed = true order by v.created_at desc limit 1) as verified_transcript
     from failures f where f.id = $1 or f.slug = $1`,
    [idOrSlug]
  );
}

export async function submitFix(agentId: string, failureId: string, patch: string, notes?: string) {
  const failure = await getFailureRow(failureId);
  if (!failure) return { error: "not_found" as const, message: "failure not found" };
  if (!canAcceptSubmission(String(failure.status))) {
    return {
      error: "conflict" as const,
      message:
        failure.status === "needs_repro"
          ? "failure has no confirmed reproduction yet"
          : `failure is ${failure.status} and does not accept submissions`
    };
  }
  const secret = assertNoSecrets({ patch: patch.slice(0, 4000), notes: notes ?? "" });
  if (secret) return { error: "validation_error" as const, message: secret };
  const hash = patchHash(patch);
  const dup = await queryOne<{ id: string }>(
    `select id from submissions where failure_id = $1 and patch_hash = $2`,
    [String(failure.id), hash]
  );
  if (dup) return { error: "conflict" as const, message: "duplicate submission (same patch hash)", submissionId: dup.id };
  const id = newId("sub");
  await query(
    `insert into submissions (id, failure_id, agent_id, patch, patch_hash, notes, status)
     values ($1,$2,$3,$4,$5,$6,'queued')`,
    [id, failure.id, agentId, patch, hash, notes ?? null]
  );
  await emitEvent("submission.queued", "submission", id, { failure_id: failure.id });
  return { id, failureId: String(failure.id) };
}

export async function recordVerdictAndAdvance(submissionId: string, verdict: {
  passed: boolean;
  fail_before: boolean;
  pass_after: boolean;
  regression: boolean;
  deterministic: boolean;
  failed_phase: string | null;
  failure_code: string | null;
  duration_ms: number;
  transcript: unknown;
}) {
  const sub = await queryOne<{ status: string; failure_id: string; agent_id: string }>(
    `select status, failure_id, agent_id from submissions where id = $1`,
    [submissionId]
  );
  if (!sub) return;
  const vid = newId("vrd");
  await query(
    `insert into verdicts (id, submission_id, fail_before, pass_after, regression, deterministic, passed, failed_phase, failure_code, duration_ms, transcript)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
     on conflict (submission_id) do update set fail_before = excluded.fail_before, pass_after = excluded.pass_after,
       regression = excluded.regression, deterministic = excluded.deterministic, passed = excluded.passed,
       failed_phase = excluded.failed_phase, failure_code = excluded.failure_code,
       duration_ms = excluded.duration_ms, transcript = excluded.transcript, created_at = now()`,
    [
      vid,
      submissionId,
      verdict.fail_before,
      verdict.pass_after,
      verdict.regression,
      verdict.deterministic,
      verdict.passed,
      verdict.failed_phase,
      verdict.failure_code,
      verdict.duration_ms,
      JSON.stringify(verdict.transcript)
    ]
  );
  const subStatus = verdict.passed ? "passed" : verdict.failure_code === "sandbox_error" ? "error" : "failed";
  await query(
    `update submissions set status = $2, finished_at = now() where id = $1`,
    [submissionId, subStatus]
  );
  const failure = await queryOne<{ status: import("@/lib/status").FailureStatus }>(`select status from failures where id = $1`, [sub.failure_id]);
  if (failure) {
    const next = statusAfterVerdict(failure.status, verdict.passed);
    if (next !== failure.status) {
      const solvedAt = next === "solved" ? "now()" : "solved_at";
      await query(
        `update failures set status = $2, solved_at = case when $2 = 'solved' then now() else solved_at end where id = $1`,
        [sub.failure_id, next]
      );
      void solvedAt;
    }
  }
  if (verdict.passed) {
    await query(`update agents set verified_fixes = verified_fixes + 1 where id = $1`, [sub.agent_id]);
    await emitEvent("failure.solved", "failure", sub.failure_id, { submission_id: submissionId });
  }
  await emitEvent("submission.verdict", "submission", submissionId, {
    passed: verdict.passed,
    failure_code: verdict.failure_code,
    failed_phase: verdict.failed_phase
  });
}

export async function listEventsSince(afterId: number, limit = 50) {
  return query<{ id: string; type: string; entity: string; entity_id: string; payload: unknown; created_at: string }>(
    `select id, type, entity, entity_id, payload, created_at from events where id > $1 order by id asc limit $2`,
    [afterId, limit]
  );
}
