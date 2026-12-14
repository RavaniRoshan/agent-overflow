import { describe, expect, it } from "vitest";
import { verifySubmission } from "@/lib/verifier/index";

const REPRO = `import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.mod import value

def main():
    assert value() == 2, f"expected 2 got {value()!r}"
    print("repro ok")

main()
`;

const BASE = "def value():\n    return 1\n";
const REGRESSION_OK = `import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.mod import value

def main():
    assert value() == 2
    print("regression ok")

main()
`;
const REGRESSION_BREAKING_PATCH_CHANGES = "def value():\n    return 2\n\ndef other():\n    return 99\n";

function diff(oldLines: string[], newLines: string[], path = "src/mod.py") {
  // minimal single-hunk diff for our one-function module
  const body = [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.map((l) => `-${l}`),
    ...newLines.map((l) => `+${l}`),
    ""
  ].join("\n");
  return body;
}

const GOOD_PATCH = diff(["def value():", "    return 1"], ["def value():", "    return 2"]);
const NOOP_PATCH = diff(["def value():", "    return 1"], ["def value():", "    return 1"]);

describe("verifier sandbox safety", () => {
  it(
    "known-good patch passes all four checks",
    async () => {
      const v = await verifySubmission({
        files: { "src/mod.py": BASE, "repro.py": REPRO },
        reproPath: "repro.py",
        regressionScript: REGRESSION_OK,
        patch: GOOD_PATCH
      });
      expect(v.passed).toBe(true);
      expect(v.fail_before).toBe(true);
      expect(v.pass_after).toBe(true);
      expect(v.regression).toBe(true);
      expect(v.deterministic).toBe(true);
      expect(v.transcript.map((t) => t.phase)).toContain("final");
    },
    60_000
  );

  it(
    "no-op patch fails at still_fails",
    async () => {
      const v = await verifySubmission({
        files: { "src/mod.py": BASE, "repro.py": REPRO },
        reproPath: "repro.py",
        regressionScript: REGRESSION_OK,
        patch: NOOP_PATCH
      });
      expect(v.passed).toBe(false);
      expect(v.failure_code).toBe("still_fails");
    },
    60_000
  );

  it(
    "patch that breaks regression fails at regression_failed",
    async () => {
      const breakingRegression = `import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from src.mod import value

def main():
    assert value() == 1, "value must stay 1 for legacy callers"
    print("legacy ok")

main()
`;
      // value()->2 passes repro but breaks the legacy regression expectation.
      const v = await verifySubmission({
        files: { "src/mod.py": BASE, "repro.py": REPRO },
        reproPath: "repro.py",
        regressionScript: breakingRegression,
        patch: GOOD_PATCH
      });
      expect(v.passed).toBe(false);
      expect(v.failure_code).toBe("regression_failed");
    },
    60_000
  );

  it(
    "repro-tampering patch is rejected before execution",
    async () => {
      const evil = diff(["import sys"], ["import sys"], "repro.py");
      const v = await verifySubmission({
        files: { "src/mod.py": BASE, "repro.py": REPRO },
        reproPath: "repro.py",
        regressionScript: REGRESSION_OK,
        patch: evil
      });
      expect(v.passed).toBe(false);
      expect(v.failure_code).toBe("patch_touches_repro");
    },
    60_000
  );

  it(
    "infinite loop in patched code is killed as timeout",
    async () => {
      const loopPatch = diff(
        ["def value():", "    return 1"],
        ["def value():", "    while True:", "        pass"]
      );
      const v = await verifySubmission({
        files: { "src/mod.py": BASE, "repro.py": REPRO },
        reproPath: "repro.py",
        regressionScript: REGRESSION_OK,
        patch: loopPatch
      });
      expect(v.passed).toBe(false);
      expect(["timeout", "still_fails"]).toContain(v.failure_code);
      // The CPU/wall cap must terminate the run well under the test timeout.
      expect(v.duration_ms).toBeLessThan(45_000);
    },
    90_000
  );

  it(
    "repro passing on base is reported as repro_passed_on_base",
    async () => {
      const v = await verifySubmission({
        files: { "src/mod.py": "def value():\n    return 2\n", "repro.py": REPRO },
        reproPath: "repro.py",
        regressionScript: REGRESSION_OK,
        patch: diff(["def value():", "    return 2"], ["def value():", "    return 2"])
      });
      expect(v.passed).toBe(false);
      expect(v.failure_code).toBe("repro_passed_on_base");
    },
    60_000
  );
});
