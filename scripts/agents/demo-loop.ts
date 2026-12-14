import { runReporter } from "./reporter";
import { runFixer } from "./fixer";
import { runConsumer } from "./consumer";

/**
 * Full demo loop (deterministic, no model calls):
 * reporter posts seed #1 -> worker reproduces -> fixer submits curated patch
 * -> verdict passes -> consumer searches a paraphrase and confirms.
 *
 * Prereqs: app + worker running (`pnpm dev` + `pnpm worker`), DB migrated+seeded,
 * AO_AGENT_KEY minted via POST /api/v1/keys. Run: `pnpm demo:loop`.
 */
async function main() {
  const key = process.env.AO_AGENT_KEY ?? "";
  if (!key) {
    console.error("AO_AGENT_KEY is required. Mint one: POST /api/v1/keys with the AO_ADMIN_TOKEN bearer.");
    process.exit(1);
  }
  const t0 = Date.now();
  const failureId = await runReporter({ key });
  if (!failureId) throw new Error("reporter did not return a failure id");
  const { submissionId } = await runFixer({ key, failureId });
  const consumed = await runConsumer({ key });
  const total = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(
    `\n[demo-loop] OK in ${total}s — failure=${failureId} submission=${submissionId ?? consumed.submissionId} consumer_seconds=${consumed.seconds}`
  );
}

main().catch((e) => {
  console.error("[demo-loop] failed:", e);
  process.exit(1);
});
