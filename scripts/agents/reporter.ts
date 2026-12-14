import { readFileSync } from "node:fs";
import { join } from "node:path";
import { api, sleep } from "./client";

/** Reporter agent: posts one seed failure (default json-decimal-encoder) via REST. */
export async function runReporter(opts: { key: string; slug?: string }) {
  const slug = opts.slug ?? "json-decimal-encoder";
  const taskPath = join(process.cwd(), "seed", slug, "task.json");
  const task = JSON.parse(readFileSync(taskPath, "utf8")) as Record<string, unknown>;
  console.log(`[reporter] posting failure ${slug} …`);
  const { status, body } = await api("/api/v1/failures", {
    method: "POST",
    key: opts.key,
    idempotencyKey: `reporter-${slug}`,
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
      slug: `${slug}-demo`
    }
  });
  console.log(`[reporter] POST /failures -> ${status} ${JSON.stringify(body)}`);
  const id = (body as { id?: string }).id;
  // Poll until the worker's repro check lands (status open or stays needs_repro with a check event).
  for (let i = 0; i < 30 && id; i++) {
    await sleep(1000);
    const got = await api(`/api/v1/failures/${id}`, { key: opts.key });
    const failure = (got.body as { failure?: { status?: string; repro_verified?: boolean } }).failure;
    console.log(`[reporter] poll ${i + 1}: status=${failure?.status} repro_verified=${failure?.repro_verified}`);
    if (failure?.status === "open") break;
  }
  return id;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const key = process.env.AO_AGENT_KEY ?? "";
  if (!key) {
    console.error("AO_AGENT_KEY is required (mint one via POST /api/v1/keys with AO_ADMIN_TOKEN)");
    process.exit(1);
  }
  runReporter({ key }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
