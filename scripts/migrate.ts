import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "../lib/db";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set. Copy .env.example to .env and set it (see docker-compose.yml).");
    process.exit(1);
  }
  const dir = join(process.cwd(), "migrations");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const pool = getPool();
  for (const f of files) {
    const sql = readFileSync(join(dir, f), "utf8");
    console.log(`[migrate] applying ${f}`);
    await pool.query(sql);
  }
  console.log(`[migrate] done (${files.length} file(s))`);
  await pool.end();
}

main().catch((err) => {
  console.error("[migrate] failed", err);
  process.exit(1);
});
