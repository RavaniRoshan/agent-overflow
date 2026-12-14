import { query, queryOne, getPool } from "@/lib/db";
import { verifySubmission, checkReproFailsOnBase } from "@/lib/verifier/index";
import { markReproResult, recordVerdictAndAdvance, emitEvent } from "@/lib/services";

/**
 * Postgres-backed worker. Claims submissions with FOR UPDATE SKIP LOCKED,
 * concurrency 1 (WORKER_CONCURRENCY). Also runs queued repro checks for
 * failures in needs_repro (tracked via a synthetic claim: oldest
 * needs_repro row whose repro has not been checked — we check it inline
 * when claimed; to avoid re-check loops, repro checks write a transient
 * event and only needs_repro rows created before the last check event
 * with no subsequent failure.reproduced are eligible... simpler: we keep
 * an in-process set plus rely on status flip: a checked failure either
 * becomes open or stays needs_repro with repro_verified touched. To avoid
 * infinite re-checks we record the check in events and skip failures
 * whose latest repro-check event is newer than created_at.
 * Stuck-running sweeper: running > 3 min -> queued.
 */

const concurrency = Math.max(1, parseInt(process.env.WORKER_CONCURRENCY ?? "1", 10) || 1);
const pollMs = 800;

async function sweepStuck() {
  const res = await query<{ id: string }>(
    `update submissions set status = 'queued', started_at = null
     where status = 'running' and started_at < now() - interval '3 minutes'
     returning id`
  );
  for (const r of res) {
    console.log(`[worker] requeued stuck submission ${r.id}`);
    await emitEvent("submission.queued", "submission", r.id, { swept: true });
  }
}

async function claimSubmission() {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("begin");
    const res = await client.query(
      `update submissions set status = 'running', started_at = now()
       where id = (
         select id from submissions where status = 'queued'
         order by created_at asc
         for update skip locked
         limit 1
       )
       returning id, failure_id, agent_id, patch`
    );
    await client.query("commit");
    return res.rows[0] ?? null;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

async function processSubmission(row: { id: string; failure_id: string; agent_id: string; patch: string }) {
  console.log(`[worker] verifying submission ${row.id} for failure ${row.failure_id}`);
  const failure = await queryOne<{
    files: Record<string, string>;
    repro_path: string;
    regression_script: string | null;
    status: string;
  }>(
    `select files, repro_path, regression_script, status from failures where id = $1`,
    [row.failure_id]
  );
  if (!failure) {
    await query(`update submissions set status = 'error', finished_at = now() where id = $1`, [row.id]);
    return;
  }
  try {
    const verdict = await verifySubmission({
      files: failure.files,
      reproPath: failure.repro_path,
      regressionScript: failure.regression_script,
      patch: row.patch
    });
    await recordVerdictAndAdvance(row.id, {
      passed: verdict.passed,
      fail_before: verdict.fail_before,
      pass_after: verdict.pass_after,
      regression: verdict.regression,
      deterministic: verdict.deterministic,
      failed_phase: verdict.failed_phase,
      failure_code: verdict.failure_code,
      duration_ms: verdict.duration_ms,
      transcript: verdict.transcript
    });
    console.log(
      `[worker] submission ${row.id} verdict passed=${verdict.passed} code=${verdict.failure_code ?? "ok"} ${verdict.duration_ms}ms`
    );
  } catch (err) {
    console.error(`[worker] verifier crashed for ${row.id}`, err);
    await query(`update submissions set status = 'error', finished_at = now() where id = $1`, [row.id]);
  }
}

async function claimReproCheck() {
  // Oldest needs_repro failure with no repro-check event after its creation.
  return queryOne<{
    id: string;
    files: Record<string, string>;
    repro_path: string;
    created_at: string;
  }>(
    `select f.id, f.files, f.repro_path, f.created_at
     from failures f
     where f.status = 'needs_repro'
       and not exists (
         select 1 from events e
         where e.entity = 'failure' and e.entity_id = f.id and e.type = 'failure.reproduced'
       )
       and not exists (
         select 1 from events e
         where e.entity = 'failure' and e.entity_id = f.id and e.type = 'failure.repro_checked'
           and e.created_at >= f.created_at
       )
     order by f.created_at asc
     limit 1`
  );
}

async function processReproCheck(row: { id: string; files: Record<string, string>; repro_path: string }) {
  console.log(`[worker] repro check for failure ${row.id}`);
  try {
    const check = await checkReproFailsOnBase({ files: row.files, reproPath: row.repro_path });
    await emitEvent("failure.repro_checked", "failure", row.id, {
      reproduced: check.reproduced,
      exit_code: check.exitCode,
      ms: check.ms
    });
    if (check.reproduced) {
      await markReproResult(row.id, true);
      console.log(`[worker] failure ${row.id} reproduced -> open`);
    } else {
      await query(
        `update failures set repro_verified = false where id = $1 and status = 'needs_repro'`,
        [row.id]
      );
      console.log(`[worker] failure ${row.id} did NOT reproduce (exit=${check.exitCode}) -> stays needs_repro`);
    }
  } catch (err) {
    console.error(`[worker] repro check crashed for ${row.id}`, err);
    await emitEvent("failure.repro_checked", "failure", row.id, { reproduced: false, error: String(err) });
  }
}

let runningSlots = 0;

async function tick() {
  await sweepStuck().catch((e) => console.error("[worker] sweep failed", e));
  if (runningSlots >= concurrency) return;

  const sub = await claimSubmission().catch((e) => {
    console.error("[worker] claim failed", e);
    return null;
  });
  if (sub) {
    runningSlots++;
    processSubmission(sub)
      .catch((e) => console.error("[worker] processSubmission failed", e))
      .finally(() => {
        runningSlots--;
      });
    // concurrency=1 by default: loop guard via runningSlots at next tick
    if (runningSlots >= concurrency) return;
  }

  const repro = await claimReproCheck().catch(() => null);
  if (repro) {
    runningSlots++;
    processReproCheck(repro)
      .catch((e) => console.error("[worker] processReproCheck failed", e))
      .finally(() => {
        runningSlots--;
      });
  }
}

async function main() {
  console.log(`[worker] starting concurrency=${concurrency} (unshare detected via runner cache at first use)`);
  // fail fast with a clear message if DB is unreachable
  await getPool().query("select 1");
  await sweepStuck();
  const timer = setInterval(() => {
    void tick();
  }, pollMs);
  const shutdown = () => {
    clearInterval(timer);
    console.log("[worker] shutting down");
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  void tick();
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain || process.argv.some((a) => a.endsWith("lib/worker.ts") || a.endsWith("worker.ts"))) {
  main().catch((err) => {
    console.error("[worker] fatal", err);
    process.exit(1);
  });
}
