import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifySubmission } from "@/lib/verifier/index";

const SEED1 = "json-decimal-encoder";

function loadSeed(slug: string) {
  const root = join(process.cwd(), "seed", slug);
  const task = JSON.parse(readFileSync(join(root, "task.json"), "utf8")) as {
    slug: string;
    files: Record<string, string>;
    repro_path: string;
    regression_script?: string | null;
  };
  const patch = readFileSync(join(root, "fix.patch"), "utf8");
  return { task, patch };
}

describe("seed corpus", () => {
  it(
    "seed #1 (json-decimal-encoder) goes fail-before -> pass-after -> regression -> deterministic",
    async () => {
      const { task, patch } = loadSeed(SEED1);
      const v = await verifySubmission({
        files: task.files,
        reproPath: task.repro_path,
        regressionScript: task.regression_script ?? null,
        patch
      });
      // readable transcript summary for humans reading test output
      const summary = v.transcript
        .map((t) => `${t.phase} exit=${t.exit_code ?? "null"} ${t.ms}ms${t.note ? ` (${t.note})` : ""}`)
        .join(" | ");
      console.log(`[seed1 verdict] passed=${v.passed} code=${v.failure_code ?? "ok"} ${v.duration_ms}ms :: ${summary}`);
      expect(v.passed).toBe(true);
      expect(v.fail_before).toBe(true);
      expect(v.pass_after).toBe(true);
      expect(v.regression).toBe(true);
      expect(v.deterministic).toBe(true);
    },
    90_000
  );
});
