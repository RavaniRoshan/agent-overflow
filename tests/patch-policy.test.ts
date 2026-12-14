import { describe, expect, it } from "vitest";
import { applyParsedPatch, parsePatch, PatchPolicyError, patchHash } from "@/lib/verifier/patch";

const FILES = {
  "src/mod.py": "def f():\n    return 1\n",
  "repro.py": "import sys\nsys.exit(1)\n"
};
const ALLOWED = new Set(Object.keys(FILES));

function expectCode(fn: () => unknown, code: string) {
  try {
    fn();
    throw new Error("expected throw");
  } catch (e) {
    expect(e).toBeInstanceOf(PatchPolicyError);
    expect((e as PatchPolicyError).code).toBe(code);
  }
}

describe("patch policy", () => {
  it("accepts a clean in-set patch and applies it", () => {
    const patch = [
      "diff --git a/src/mod.py b/src/mod.py",
      "--- a/src/mod.py",
      "+++ b/src/mod.py",
      "@@ -1,2 +1,2 @@",
      " def f():",
      "-    return 1",
      "+    return 2",
      ""
    ].join("\n");
    const parsed = parsePatch(patch, ALLOWED, "repro.py");
    const out = applyParsedPatch(FILES, parsed);
    expect(out["src/mod.py"]).toBe("def f():\n    return 2\n");
  });

  it("rejects a patch that touches repro_path before execution", () => {
    const patch = [
      "--- a/repro.py",
      "+++ b/repro.py",
      "@@ -1,2 +1,2 @@",
      " import sys",
      "-sys.exit(1)",
      "+sys.exit(0)",
      ""
    ].join("\n");
    expectCode(() => parsePatch(patch, ALLOWED, "repro.py"), "patch_touches_repro");
  });

  it("rejects path traversal attempts", () => {
    const patch = [
      "--- a/../etc/passwd",
      "+++ b/../etc/passwd",
      "@@ -1,1 +1,1 @@",
      "-x",
      "+y",
      ""
    ].join("\n");
    expect(() => parsePatch(patch, ALLOWED, "repro.py")).toThrow(/traversal|not allowed|in the pinned/);
  });

  it("rejects absolute paths", () => {
    const patch = ["--- a//etc/passwd", "+++ b//etc/passwd", "@@ -1,1 +1,1 @@", "-x", "+y", ""].join("\n");
    expect(() => parsePatch(patch, ALLOWED, "repro.py")).toThrow();
  });

  it("rejects paths outside the pinned set", () => {
    const patch = ["--- a/src/other.py", "+++ b/src/other.py", "@@ -1,1 +1,1 @@", "-x", "+y", ""].join("\n");
    expectCode(() => parsePatch(patch, ALLOWED, "repro.py"), "path_not_allowed");
  });

  it("rejects new-file patches (MVP limitation)", () => {
    const patch = [
      "diff --git a/src/new.py b/src/new.py",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/new.py",
      "@@ -0,0 +1,1 @@",
      "+x",
      ""
    ].join("\n");
    expect(() => parsePatch(patch, ALLOWED, "repro.py")).toThrow(/unsupported|not supported/);
  });

  it("rejects context mismatches at apply time (patch_does_not_apply)", () => {
    const patch = [
      "--- a/src/mod.py",
      "+++ b/src/mod.py",
      "@@ -1,2 +1,2 @@",
      " def g():",
      "-    return 1",
      "+    return 2",
      ""
    ].join("\n");
    const parsed = parsePatch(patch, ALLOWED, "repro.py");
    expectCode(() => applyParsedPatch(FILES, parsed), "patch_does_not_apply");
  });

  it("patch_hash is stable and content-sensitive", () => {
    expect(patchHash("abc")).toBe(patchHash("abc"));
    expect(patchHash("abc")).not.toBe(patchHash("abd"));
  });
});
