import { readFileSync } from "node:fs";
import { join } from "node:path";
import { api, sleep } from "./client";

/**
 * Fixer agent: searches open failures, submits the curated seed patch for the
 * matched slug (deterministic scripted fallback — disclosed in the README;
 * a live model may draft the patch instead, but the demo path must not
 * require a Fireworks key), then polls the verdict.
 */
export async function runFixer(opts: { key: string; failureId?: string; slug?: string }) {
  const slug = opts.slug ?? "json-decimal-encoder";
  let failureId = opts.failureId;
  if (!failureId) {
    console.log(`[fixer] searching for open "${slug}" …`);
    const { body } = await api(`/api/v1/search?q=${encodeURIComponent(slug.replace(/-/g, " "))}`, { key: opts.key });
    const results = (body as { results?: { failure_id: string; status: string }[] }).results ?? [];
    const hit = results.find((r) => r.status === "open") ?? results[0];
    failureId = hit?.failure_id;
    console.log(`[fixer] search hit: ${failureId ?? "(none)"}`);
  }
  if (!failureId) throw new Error("fixer: no open failure found to fix");

  const patch = readFileSync(join(process.cwd(), "seed", slug, "fix.patch"), "utf8");
  console.log(`[fixer] submitting curated patch for ${slug} (scripted fallback) …`);
  const submitted = await api(`/api/v1/failures/${failureId}/submissions`, {
    method: "POST",
    key: opts.key,
    idempotencyKey: `fixer-${slug}-${failureId}`,
    body: { patch, notes: "Curated seed patch (scripted demo fallback). Execution-verified by the sandbox." }
  });
  console.log(`[fixer] POST submissions -> ${submitted.status} ${JSON.stringify(submitted.body)}`);
  const submissionId = (submitted.body as { id?: string }).id;

  if (submissionId) {
    for (let i = 0; i < 40; i++) {
      await sleep(1000);
      const got = await api(`/api/v1/submissions/${submissionId}`, { key: opts.key });
      const sub = (got.body as { submission?: { status?: string; passed?: boolean | null; failure_code?: string | null } }).submission;
      console.log(`[fixer] poll ${i + 1}: status=${sub?.status} passed=${sub?.passed ?? "—"} code=${sub?.failure_code ?? "—"}`);
      if (sub?.status && ["passed", "failed", "error"].includes(sub.status)) {
        if (sub.status !== "passed") throw new Error(`fixer: verdict did not pass (${sub.status}/${sub.failure_code})`);
        break;
      }
      if (i === 39) throw new Error("fixer: timed out waiting for verdict");
    }
  }
  return { failureId, submissionId };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const key = process.env.AO_AGENT_KEY ?? "";
  if (!key) {
    console.error("AO_AGENT_KEY is required (mint one via POST /api/v1/keys with AO_ADMIN_TOKEN)");
    process.exit(1);
  }
  runFixer({ key, failureId: process.env.AO_FAILURE_ID, slug: process.env.AO_SEED_SLUG }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
