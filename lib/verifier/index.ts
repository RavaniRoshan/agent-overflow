import { applyParsedPatch, filesHash, parsePatch, PatchPolicyError } from "./patch";
import { runPythonScript } from "./runner";
import { sha256 } from "@/lib/util";

export { parsePatch, applyParsedPatch, filesHash, PatchPolicyError } from "./patch";
export type { ParsedFilePatch, ParsedHunk, PatchErrorCode } from "./patch";
export { runPythonScript, tail } from "./runner";
export type { RunResult } from "./runner";

export type FailureCode =
  | "repro_passed_on_base"
  | "patch_does_not_apply"
  | "patch_touches_repro"
  | "path_not_allowed"
  | "still_fails"
  | "regression_failed"
  | "nondeterministic"
  | "timeout"
  | "sandbox_error";

export const FAILURE_MESSAGES: Record<FailureCode, string> = {
  repro_passed_on_base: "This repro passes on the posted files; the failure is not reproducible.",
  patch_does_not_apply: "The patch does not apply to the pinned files.",
  patch_touches_repro: "The reproduction is pinned and cannot be modified.",
  path_not_allowed: "The patch touches a path outside the pinned file set.",
  still_fails: "The repro still fails after the patch.",
  regression_failed: "The patch breaks the regression suite.",
  nondeterministic: "The result is not deterministic across two runs.",
  timeout: "The submission exceeded the execution budget.",
  sandbox_error: "The sandbox failed; retry or contact the maintainer."
};

export interface TranscriptEntry {
  phase: string;
  exit_code?: number | null;
  ms: number;
  stdout_tail?: string;
  stderr_tail?: string;
  runs?: number;
  identical?: boolean;
  note?: string;
}

export interface VerdictInput {
  files: Record<string, string>;
  reproPath: string;
  regressionScript?: string | null;
  patch: string;
}

export interface VerdictResult {
  passed: boolean;
  fail_before: boolean;
  pass_after: boolean;
  regression: boolean;
  deterministic: boolean;
  failed_phase: string | null;
  failure_code: FailureCode | null;
  duration_ms: number;
  transcript: TranscriptEntry[];
  files_hash: string;
  repro_hash: string;
}

const PHASE_WALL_MS = { repro: 15_000, regression: 20_000 } as const;
const CPU_SECONDS = 10;
const MEM_MB = 256;

export async function verifySubmission(input: VerdictInput): Promise<VerdictResult> {
  const started = Date.now();
  const transcript: TranscriptEntry[] = [];
  const allowed = new Set(Object.keys(input.files));
  const baseFilesHash = filesHash(input.files);
  const reproHash = sha256(input.files[input.reproPath] ?? "");

  const result = (over: Partial<VerdictResult>): VerdictResult => ({
    passed: false,
    fail_before: false,
    pass_after: false,
    regression: false,
    deterministic: false,
    failed_phase: null,
    failure_code: null,
    duration_ms: Date.now() - started,
    transcript,
    files_hash: baseFilesHash,
    repro_hash: reproHash,
    ...(over ?? {})
  });

  // Phase: parse patch policy (before any execution).
  let parsed;
  try {
    parsed = parsePatch(input.patch, allowed, input.reproPath);
  } catch (err) {
    if (err instanceof PatchPolicyError) {
      const code: FailureCode =
        err.code === "patch_touches_repro"
          ? "patch_touches_repro"
          : err.code === "path_not_allowed"
            ? "path_not_allowed"
            : "patch_does_not_apply";
      transcript.push({ phase: "preparing", exit_code: null, ms: 0, note: err.message });
      return result({ failed_phase: "preparing", failure_code: code });
    }
    transcript.push({ phase: "preparing", exit_code: null, ms: 0, note: String(err) });
    return result({ failed_phase: "preparing", failure_code: "sandbox_error" });
  }

  let patchedFiles: Record<string, string>;
  try {
    patchedFiles = applyParsedPatch(input.files, parsed);
  } catch (err) {
    if (err instanceof PatchPolicyError) {
      transcript.push({ phase: "applying", exit_code: null, ms: 0, note: err.message });
      return result({ failed_phase: "applying", failure_code: "patch_does_not_apply" });
    }
    transcript.push({ phase: "applying", exit_code: null, ms: 0, note: String(err) });
    return result({ failed_phase: "applying", failure_code: "sandbox_error" });
  }
  transcript.push({ phase: "preparing", exit_code: 0, ms: Date.now() - started });

  // Phase: fail_before (repro must fail on pinned base).
  const fb = await runPythonScript({
    files: input.files,
    scriptRelPath: input.reproPath,
    wallTimeoutMs: PHASE_WALL_MS.repro,
    cpuSeconds: CPU_SECONDS,
    memMb: MEM_MB
  });
  transcript.push({
    phase: "fail_before",
    exit_code: fb.exitCode,
    ms: fb.ms,
    stdout_tail: fb.stdoutTail,
    stderr_tail: fb.stderrTail
  });
  if (fb.timedOut) {
    return result({ failed_phase: "fail_before", failure_code: "timeout" });
  }
  if (fb.exitCode === null) {
    return result({ failed_phase: "fail_before", failure_code: "sandbox_error" });
  }
  const failBefore = fb.exitCode !== 0;
  if (!failBefore) {
    return result({ fail_before: false, failed_phase: "fail_before", failure_code: "repro_passed_on_base" });
  }

  // Phase: pass_after.
  const pa = await runPythonScript({
    files: patchedFiles,
    scriptRelPath: input.reproPath,
    wallTimeoutMs: PHASE_WALL_MS.repro,
    cpuSeconds: CPU_SECONDS,
    memMb: MEM_MB
  });
  transcript.push({
    phase: "pass_after",
    exit_code: pa.exitCode,
    ms: pa.ms,
    stdout_tail: pa.stdoutTail,
    stderr_tail: pa.stderrTail
  });
  if (pa.timedOut) {
    return result({ fail_before: true, failed_phase: "pass_after", failure_code: "timeout" });
  }
  if (pa.exitCode === null) {
    return result({ fail_before: true, failed_phase: "pass_after", failure_code: "sandbox_error" });
  }
  const passAfter = pa.exitCode === 0;
  if (!passAfter) {
    return result({ fail_before: true, failed_phase: "pass_after", failure_code: "still_fails" });
  }

  // Phase: regression (script lives OUTSIDE the patchable file set; materialized per-run).
  let regressionOk = true;
  let regressionRunMs = 0;
  if (input.regressionScript) {
    const rg = await runPythonScript({
      files: patchedFiles,
      extraFiles: { "__regression.py": input.regressionScript },
      scriptRelPath: "__regression.py",
      wallTimeoutMs: PHASE_WALL_MS.regression,
      cpuSeconds: CPU_SECONDS,
      memMb: MEM_MB
    });
    regressionRunMs = rg.ms;
    transcript.push({
      phase: "regression",
      exit_code: rg.exitCode,
      ms: rg.ms,
      stdout_tail: rg.stdoutTail,
      stderr_tail: rg.stderrTail
    });
    if (rg.timedOut) {
      return result({
        fail_before: true,
        pass_after: true,
        failed_phase: "regression",
        failure_code: "timeout"
      });
    }
    if (rg.exitCode === null) {
      return result({
        fail_before: true,
        pass_after: true,
        failed_phase: "regression",
        failure_code: "sandbox_error"
      });
    }
    regressionOk = rg.exitCode === 0;
    if (!regressionOk) {
      return result({
        fail_before: true,
        pass_after: true,
        failed_phase: "regression",
        failure_code: "regression_failed"
      });
    }
  } else {
    transcript.push({ phase: "regression", exit_code: 0, ms: 0, note: "no regression script supplied" });
  }

  // Phase: determinism — repeat fail_before + pass_after (+ regression when present) and compare exit codes.
  const detStarted = Date.now();
  const fb2 = await runPythonScript({
    files: input.files,
    scriptRelPath: input.reproPath,
    wallTimeoutMs: PHASE_WALL_MS.repro,
    cpuSeconds: CPU_SECONDS,
    memMb: MEM_MB
  });
  const pa2 = await runPythonScript({
    files: patchedFiles,
    scriptRelPath: input.reproPath,
    wallTimeoutMs: PHASE_WALL_MS.repro,
    cpuSeconds: CPU_SECONDS,
    memMb: MEM_MB
  });
  let identical =
    fb2.exitCode === fb.exitCode && pa2.exitCode === pa.exitCode && !fb2.timedOut && !pa2.timedOut;
  if (input.regressionScript) {
    const rg2 = await runPythonScript({
      files: patchedFiles,
      extraFiles: { "__regression.py": input.regressionScript },
      scriptRelPath: "__regression.py",
      wallTimeoutMs: PHASE_WALL_MS.regression,
      cpuSeconds: CPU_SECONDS,
      memMb: MEM_MB
    });
    identical = identical && rg2.exitCode === 0 && !rg2.timedOut;
    regressionRunMs += rg2.ms;
  }
  const detMs = Date.now() - detStarted;
  transcript.push({
    phase: "determinism",
    exit_code: identical ? 0 : 1,
    ms: detMs,
    runs: 2,
    identical
  });
  if (fb2.timedOut || pa2.timedOut) {
    return result({
      fail_before: true,
      pass_after: true,
      regression: regressionOk,
      failed_phase: "determinism",
      failure_code: "timeout"
    });
  }
  if (!identical) {
    return result({
      fail_before: true,
      pass_after: true,
      regression: regressionOk,
      failed_phase: "determinism",
      failure_code: "nondeterministic"
    });
  }

  const passed = failBefore && passAfter && regressionOk && identical;
  transcript.push({
    phase: "final",
    exit_code: passed ? 0 : 1,
    ms: Date.now() - started,
    note: passed ? "passed" : "failed"
  });
  return result({
    passed,
    fail_before: failBefore,
    pass_after: passAfter,
    regression: regressionOk,
    deterministic: identical,
    failed_phase: passed ? null : "determinism",
    failure_code: passed ? null : "nondeterministic"
  });
}

/** Repro-only check used when a failure is posted: does it fail on its pinned files? */
export async function checkReproFailsOnBase(input: {
  files: Record<string, string>;
  reproPath: string;
}): Promise<{ reproduced: boolean; timedOut: boolean; exitCode: number | null; ms: number; stdoutTail: string; stderrTail: string }> {
  const r = await runPythonScript({
    files: input.files,
    scriptRelPath: input.reproPath,
    wallTimeoutMs: PHASE_WALL_MS.repro,
    cpuSeconds: CPU_SECONDS,
    memMb: MEM_MB
  });
  return {
    reproduced: !r.timedOut && r.exitCode !== null && r.exitCode !== 0,
    timedOut: r.timedOut,
    exitCode: r.exitCode,
    ms: r.ms,
    stdoutTail: r.stdoutTail,
    stderrTail: r.stderrTail
  };
}
