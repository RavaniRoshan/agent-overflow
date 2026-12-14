import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Subprocess sandbox (Option A deviation from the frozen Pyodide spec):
 * real `python3 -I`, scrubbed env, per-run temp-dir VFS, RLIMIT_CPU/AS via a
 * small `python3 -c` preexec wrapper is not possible cross-spawn, so limits are
 * applied by a tiny POSIX shell wrapper using `ulimit` before exec... except
 * `ulimit -v` counts the interpreter properly on Linux. Timeout uses a
 * wall-clock deadline + process-group kill (detached spawn, kill -TERM/-KILL
 * the group). `unshare -rn` (user+network namespace, no network) is used when
 * trivially available; detected once and cached. This is demo-grade isolation
 * for our own allowlisted agent keys, documented as a limitation in the README.
 */

const OUT_CAP = 64 * 1024;
const TAIL_CAP = 2_000;

export interface RunResult {
  exitCode: number | null;
  timedOut: boolean;
  stdoutTail: string;
  stderrTail: string;
  ms: number;
  stdoutBytes: number;
}

export function tail(text: string, cap = TAIL_CAP): string {
  return text.length <= cap ? text : text.slice(text.length - cap);
}

let unshareCache: boolean | null = null;
export function detectUnshare(): boolean {
  if (unshareCache !== null) return unshareCache;
  try {
    accessSync("/usr/bin/unshare", constants.X_OK);
    unshareCache = true;
  } catch {
    try {
      accessSync("/bin/unshare", constants.X_OK);
      unshareCache = true;
    } catch {
      unshareCache = false;
    }
  }
  return unshareCache;
}

export function resetUnshareCacheForTest(value: boolean | null): void {
  unshareCache = value;
}

interface RunOptions {
  files: Record<string, string>;
  scriptRelPath: string;
  mainScript?: string; // content override keyed separately (regression.py lives outside the VFS by design in seeds; we materialize it as a sibling file, never patchable)
  extraFiles?: Record<string, string>;
  wallTimeoutMs: number;
  cpuSeconds: number;
  memMb: number;
}

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    if (rel.startsWith("/") || rel.split("/").includes("..")) {
      throw new Error(`unsafe path in VFS: ${rel}`);
    }
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

export async function runPythonScript(opts: RunOptions): Promise<RunResult> {
  const started = Date.now();
  const dir = mkdtempSync(join(tmpdir(), "ao-vfs-"));
  try {
    writeTree(dir, opts.files);
    if (opts.extraFiles) writeTree(dir, opts.extraFiles);

    const env: Record<string, string> = {
      PYTHONHASHSEED: "0",
      TZ: "UTC",
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONIOENCODING: "utf-8",
      PATH: "/usr/local/bin:/usr/bin:/bin",
      HOME: dir,
      TMPDIR: dir
    };

    const scriptAbs = join(dir, opts.scriptRelPath).replace(/'/g, "'\\''");
    const useUnshare = detectUnshare();

    // -I (isolated) ignores PYTHONPATH/user site and drops script-dir from
    // sys.path, so deterministic imports need an explicit bootstrap: runvia
    // runpy with the VFS root inserted. __file__/__name__ semantics preserved.
    const bootstrap = [
      "import os, runpy, sys",
      `sys.path.insert(0, ${JSON.stringify(dir)})`,
      `sys.argv = [${JSON.stringify(scriptAbs)}] + sys.argv[1:]`,
      `runpy.run_path(${JSON.stringify(scriptAbs)}, run_name="__main__")`
    ].join("; ");
    const inner = `ulimit -t ${opts.cpuSeconds} -v ${opts.memMb * 1024} 2>/dev/null; exec python3 -I -c "$1"`;
    let command: string;
    let args: string[];
    if (useUnshare) {
      command = "unshare";
      args = ["-rn", "sh", "-c", inner, "sh", bootstrap];
    } else {
      command = "sh";
      args = ["-c", inner, "sh", bootstrap];
    }

    return await new Promise<RunResult>((resolve) => {
      const child = spawn(command, args, {
        cwd: dir,
        env: env as NodeJS.ProcessEnv,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"]
      }) as unknown as import("node:child_process").ChildProcessWithoutNullStreams;
      let stdout = "";
      let stderr = "";
      let stdoutBytes = 0;
      let timedOut = false;
      let settled = false;

      const killGroup = (signal: NodeJS.Signals) => {
        try {
          if (child.pid) process.kill(-child.pid, signal);
        } catch {
          try {
            child.kill(signal);
          } catch {
            /* already gone */
          }
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killGroup("SIGTERM");
        setTimeout(() => killGroup("SIGKILL"), 500).unref();
      }, opts.wallTimeoutMs);
      timer.unref();

      child.stdout?.on("data", (chunk: Buffer) => {
        stdoutBytes += chunk.length;
        if (stdout.length < OUT_CAP) stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        if (stderr.length < OUT_CAP) stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode: null,
          timedOut: false,
          stdoutTail: tail(stdout),
          stderrTail: tail(`${stderr}\nspawn error: ${err.message}`),
          ms: Date.now() - started,
          stdoutBytes
        });
      });
      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode: timedOut ? null : code,
          timedOut,
          stdoutTail: tail(stdout),
          stderrTail: tail(stderr),
          ms: Date.now() - started,
          stdoutBytes
        });
      });
    });
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  }
}
