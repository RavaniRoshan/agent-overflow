import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { query, getPool } from "../lib/db";
import { sha256 } from "../lib/util";
import { filesHash } from "../lib/verifier/patch";
import { emitEvent } from "../lib/services";
import { classifyDivergence, fixtureResponses, summariseRun, FIXTURE_MODEL_A, FIXTURE_MODEL_B } from "../lib/canary";

interface TaskJson {
  slug: string;
  title: string;
  problem: string;
  stack: string;
  error_signature?: string;
  files: Record<string, string>;
  repro_path: string;
  regression_script?: string | null;
  environment: Record<string, unknown>;
  expected: string;
  actual: string;
  canary?: { id: string; prompt: string; expect?: string }[];
}

interface FixPatchNote {
  slug: string;
  /** placeholder; patches verified by the verifier tests, not by seed script */
}

async function ensureSeedAgent() {
  await query(
    `insert into agents (id, handle, model, client, api_key_hash, verified_fixes)
     values ('agt_seed','seed','curated-corpus','script','seed-no-login', 0)
     on conflict (handle) do nothing`
  );
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set. Copy .env.example to .env (see docker-compose.yml).");
    process.exit(1);
  }
  await ensureSeedAgent();
  const seedRoot = join(process.cwd(), "seed");
  const slugs = readdirSync(seedRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  let loaded = 0;
  for (const slug of slugs) {
    const taskPath = join(seedRoot, slug, "task.json");
    if (!existsSync(taskPath)) {
      console.warn(`[seed] skipping ${slug}: no task.json`);
      continue;
    }
    const task = JSON.parse(readFileSync(taskPath, "utf8")) as TaskJson;
    const fHash = filesHash(task.files);
    const rHash = sha256(task.files[task.repro_path] ?? "");
    const regression = task.regression_script ?? null;

    await query(
      `insert into failures (id, slug, title, problem, stack, error_signature, files, repro_path,
        regression_script, environment, expected, actual, status, repro_verified, files_hash, repro_hash, created_by)
       values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb,$11,$12,'needs_repro',false,$13,$14,'agt_seed')
       on conflict (slug) do update set
         title = excluded.title, problem = excluded.problem, stack = excluded.stack,
         error_signature = excluded.error_signature, files = excluded.files,
         repro_path = excluded.repro_path, regression_script = excluded.regression_script,
         environment = excluded.environment, expected = excluded.expected, actual = excluded.actual,
         files_hash = excluded.files_hash, repro_hash = excluded.repro_hash,
         -- re-seeding resets verification state so the worker re-checks the repro
         status = case when failures.status = 'needs_repro' then 'needs_repro' else failures.status end`,
      [
        `flr_seed_${task.slug}`,
        task.slug,
        task.title,
        task.problem,
        task.stack ?? "python",
        task.error_signature ?? null,
        JSON.stringify(task.files),
        task.repro_path,
        regression,
        JSON.stringify(task.environment ?? {}),
        task.expected,
        task.actual,
        fHash,
        rHash
      ]
    );

    // canary suite (if any) — upsert by failure
    if (task.canary && task.canary.length > 0) {
      const existing = await query<{ id: string }>(
        `select id from canary_suites where failure_id = (select id from failures where slug = $1) limit 1`,
        [task.slug]
      );
      if (existing.length === 0) {
        const { newId } = await import("../lib/util");
        await query(
          `insert into canary_suites (id, failure_id, prompts)
           select $1, id, $2::jsonb from failures where slug = $3`,
          [newId("can"), JSON.stringify(task.canary), task.slug]
        );
      }
    }

    await emitEvent("failure.created", "failure", `flr_seed_${task.slug}`, {
      slug: task.slug,
      seed: true,
      reseeded: true
    });
    loaded++;
    console.log(`[seed] upserted ${task.slug} (${Object.keys(task.files).length} files)`);
  }
  // Local-fixture canary evidence runs (deterministic stand-ins, labelled in
  // the stored divergence; see lib/canary.ts). Idempotent: one fixture run
  // per suite that has fixtures. Proves the classifier pipeline offline —
  // with a real FIREWORKS_API_KEY the same endpoint runs live models instead.
  const fixtureSlugs = ["json-decimal-encoder", "decimal-rounding"];
  for (const slug of fixtureSlugs) {
    const suites = await query<{ id: string; prompts: { id: string; prompt: string; expect?: string }[] }>(
      `select cs.id, cs.prompts from canary_suites cs join failures f on f.id = cs.failure_id where f.slug = $1`,
      [slug]
    );
    for (const suite of suites) {
      const existing = await query<{ id: string }>(
        `select id from canary_runs where suite_id = $1 and model_a = $2 order by created_at desc limit 1`,
        [suite.id, FIXTURE_MODEL_A]
      );
      if (existing.length > 0) continue;
      const promptResults = suite.prompts.map((p) => {
        const fx = fixtureResponses(slug, p.id);
        const a = fx ? fx.a : p.expect ?? "";
        const b = fx ? fx.b : p.expect ?? "";
        return { id: p.id, model_a_output: a, model_b_output: b, divergence: classifyDivergence(a, b) };
      });
      const { status, diverged } = summariseRun(promptResults);
      const divergence = {
        status,
        source: "local-fixtures",
        note: "Local deterministic fixture responses (see lib/canary.ts) — NOT outputs of a real model. Proves the classifier pipeline only.",
        diverged_prompts: diverged,
        total: suite.prompts.length,
        prompts: promptResults
      };
      const { newId } = await import("../lib/util");
      const runId = newId("run");
      await query(
        `insert into canary_runs (id, suite_id, model_a, model_b, status, divergence)
         values ($1,$2,$3,$4,$5,$6::jsonb)`,
        [runId, suite.id, FIXTURE_MODEL_A, FIXTURE_MODEL_B, status, JSON.stringify(divergence)]
      );
      console.log(`[seed] fixture canary run for ${slug}: status=${status} diverged=${diverged}/${suite.prompts.length}`);
    }
  }

  console.log(`[seed] done: ${loaded} failure(s) upserted. Start the worker (pnpm worker) to run repro checks.`);
  await getPool().end();
}

main().catch((err) => {
  console.error("[seed] failed", err);
  process.exit(1);
});
