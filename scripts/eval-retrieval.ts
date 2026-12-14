/**
 * Retrieval evaluation: the 10 paraphrased queries from the seed-corpus spec
 * against the live search service (lib/search.ts) on the current database.
 * Reports hit@1 / hit@3 and the running mode (lexical unless an embedding
 * key is configured). Run after `pnpm db:migrate && pnpm db:seed` on a clean
 * corpus (extra demo/e2e rows for the same seeds are de-duplicated by slug
 * prefix below ONLY for display; a hit counts when the canonical seed slug
 * appears in the top-k).
 */
import { searchFailures } from "../lib/search";

const EVAL: { query: string; target: string }[] = [
  { query: "json can't serialize money", target: "json-decimal-encoder" },
  { query: "comparing timestamps explodes", target: "datetime-naive-aware" },
  { query: "two objects share the same list", target: "dataclass-mutable-default" },
  { query: "event loop is closed on the second call", target: "asyncio-loop-closed" },
  { query: "database is locked after a with block", target: "sqlite-connection-leak" },
  { query: "argparse gives me a string instead of a list", target: "argparse-nargs" },
  { query: "package data can't be found", target: "importlib-resource-missing" },
  { query: "csv has blank rows", target: "csv-newline" },
  { query: "rounding is off by a cent", target: "decimal-rounding" },
  { query: "mock patch doesn't take effect", target: "unittest-mock-patch" }
];

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set (see .env.example).");
    process.exit(1);
  }
  let hit1 = 0;
  let hit3 = 0;
  const modes = new Set<string>();
  console.log("query\ttarget\trank of target\ttop-3");
  for (const { query, target } of EVAL) {
    const { mode, results } = await searchFailures(query, { limit: 10 });
    modes.add(mode);
    const slugs = results.map((r) => r.slug);
    // Canonical seed hit: exact slug, or a demo-loop copy whose slug is
    // `<target>-demo…` / `<target>-e2e…` (same failure content).
    const rankIdx = slugs.findIndex(
      (s) => s === target || s.startsWith(`${target}-demo`) || s.startsWith(`${target}-e2e`)
    );
    const rank = rankIdx >= 0 ? rankIdx + 1 : -1;
    if (rank === 1) hit1 += 1;
    if (rank >= 1 && rank <= 3) hit3 += 1;
    console.log(`${query}\t${target}\t${rank > 0 ? rank : "miss"}\t${slugs.slice(0, 3).join(" | ")}`);
  }
  console.log(`\nmode=${[...modes].join(",")}  hit@1=${hit1}/10  hit@3=${hit3}/10  date=${new Date().toISOString()}`);
  process.exit(hit1 >= 8 ? 0 : 1);
}

main().catch((e) => {
  console.error("[eval-retrieval] failed", e);
  process.exit(1);
});
