import { createHash } from "node:crypto";
import { sha256 } from "@/lib/util";

export const MAX_PATCH_BYTES = 100_000;
export const MAX_CHANGED_LINES = 2_000;
export const MAX_PATCH_FILES = 20;

export interface ParsedHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
}

export interface ParsedFilePatch {
  oldPath: string;
  newPath: string;
  hunks: ParsedHunk[];
}

export type PatchErrorCode =
  | "patch_does_not_apply"
  | "patch_touches_repro"
  | "path_not_allowed"
  | "sandbox_error";

export class PatchPolicyError extends Error {
  code: PatchErrorCode;
  constructor(code: PatchErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function sanitizePath(raw: string): string {
  let p = raw.trim();
  if (p === "/dev/null") return p;
  // strip a/ b/ prefixes
  if (p.startsWith("a/") || p.startsWith("b/")) p = p.slice(2);
  const tab = p.indexOf("\t");
  if (tab >= 0) p = p.slice(0, tab);
  return p.trim();
}

export function checkPathAllowed(path: string, allowed: Set<string>, reproPath: string): void {
  if (!path || path === "/dev/null") {
    throw new PatchPolicyError("patch_does_not_apply", `invalid patch path "${path}"`);
  }
  if (path.startsWith("/") || path.startsWith("\\")) {
    throw new PatchPolicyError("path_not_allowed", `absolute paths are not allowed: ${path}`);
  }
  const parts = path.split("/");
  if (parts.some((seg) => seg === ".." || seg === "." || seg === "")) {
    throw new PatchPolicyError("path_not_allowed", `path traversal rejected: ${path}`);
  }
  if (path === reproPath) {
    throw new PatchPolicyError("patch_touches_repro", "the reproduction is pinned and cannot be modified");
  }
  if (!allowed.has(path)) {
    throw new PatchPolicyError("path_not_allowed", `path "${path}" is not in the pinned file set`);
  }
}

/** Parse a unified diff. Throws PatchPolicyError on policy violations. */
export function parsePatch(
  patch: string,
  allowedPaths: Set<string>,
  reproPath: string
): ParsedFilePatch[] {
  if (!patch || !patch.trim()) {
    throw new PatchPolicyError("patch_does_not_apply", "empty patch");
  }
  if (Buffer.byteLength(patch, "utf8") > MAX_PATCH_BYTES) {
    throw new PatchPolicyError("patch_does_not_apply", `patch exceeds ${MAX_PATCH_BYTES} bytes`);
  }
  if (patch.includes("\0")) {
    throw new PatchPolicyError("patch_does_not_apply", "binary patches are not accepted");
  }
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  const files: ParsedFilePatch[] = [];
  let i = 0;
  let changedLines = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("diff --git ")) {
      i++;
      continue;
    }
    if (line.startsWith("--- ")) {
      const oldPath = sanitizePath(line.slice(4));
      const plus = lines[i + 1] ?? "";
      if (!plus.startsWith("+++ ")) {
        throw new PatchPolicyError("patch_does_not_apply", "malformed diff: missing +++ line");
      }
      const newPath = sanitizePath(plus.slice(4));
      i += 2;
      // Reject new/deleted files, mode changes, binary markers (MVP policy).
      if (oldPath === "/dev/null" || newPath === "/dev/null") {
        throw new PatchPolicyError("patch_does_not_apply", "new or deleted files are not supported (MVP limitation)");
      }
      checkPathAllowed(oldPath, allowedPaths, reproPath);
      checkPathAllowed(newPath, allowedPaths, reproPath);
      if (oldPath !== newPath) {
        throw new PatchPolicyError("patch_does_not_apply", "renames are not supported");
      }
      const hunks: ParsedHunk[] = [];
      while (i < lines.length && lines[i].startsWith("@@")) {
        const m = lines[i].match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
        if (!m) throw new PatchPolicyError("patch_does_not_apply", `malformed hunk header: ${lines[i]}`);
        const hunk: ParsedHunk = {
          oldStart: parseInt(m[1], 10),
          oldCount: m[2] === undefined ? 1 : parseInt(m[2], 10),
          newStart: parseInt(m[3], 10),
          newCount: m[4] === undefined ? 1 : parseInt(m[4], 10),
          lines: []
        };
        i++;
        let consumedOld = 0;
        let consumedNew = 0;
        while (i < lines.length) {
          const l = lines[i];
          if (l.startsWith("\\")) {
            // "\ No newline at end of file" — treat previous content line as final without newline;
            // our applier works line-array based, so just record it.
            hunk.lines.push(l);
            i++;
            continue;
          }
          if (consumedOld >= hunk.oldCount && consumedNew >= hunk.newCount) break;
          const tag = l[0];
          if (tag === " " || tag === "-" || tag === "+") {
            hunk.lines.push(l);
            if (tag === " " || tag === "-") consumedOld++;
            if (tag === " " || tag === "+") consumedNew++;
            if (tag !== " ") changedLines++;
            i++;
          } else if (l === "") {
            // an empty context line (some tools emit a bare empty line)
            hunk.lines.push(" ");
            consumedOld++;
            consumedNew++;
            i++;
          } else {
            break;
          }
        }
        hunks.push(hunk);
      }
      files.push({ oldPath, newPath, hunks });
      continue;
    }
    if (
      line.startsWith("Binary files ") ||
      line.startsWith("GIT binary patch") ||
      line.startsWith("old mode") ||
      line.startsWith("new mode") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode") ||
      line.startsWith("similarity index") ||
      line.startsWith("rename from") ||
      line.startsWith("rename to")
    ) {
      throw new PatchPolicyError(
        "patch_does_not_apply",
        `unsupported diff feature: ${line.split("\n")[0]}`
      );
    }
    i++;
  }

  if (files.length === 0) {
    throw new PatchPolicyError("patch_does_not_apply", "no file patches found in diff");
  }
  if (files.length > MAX_PATCH_FILES) {
    throw new PatchPolicyError("patch_does_not_apply", `patch touches more than ${MAX_PATCH_FILES} files`);
  }
  if (changedLines > MAX_CHANGED_LINES) {
    throw new PatchPolicyError("patch_does_not_apply", `patch changes more than ${MAX_CHANGED_LINES} lines`);
  }
  const seen = new Set<string>();
  for (const f of files) {
    if (seen.has(f.newPath)) throw new PatchPolicyError("patch_does_not_apply", `duplicate patch for ${f.newPath}`);
    seen.add(f.newPath);
  }
  return files;
}

/**
 * Apply a parsed patch to a path->content map. Returns a new map.
 * Throws PatchPolicyError("patch_does_not_apply") when context doesn't match
 * (strict, no fuzzing — the pinned base either matches exactly or the patch is rejected).
 */
export function applyParsedPatch(
  files: Record<string, string>,
  parsed: ParsedFilePatch[]
): Record<string, string> {
  const out: Record<string, string> = { ...files };
  for (const fp of parsed) {
    const original = out[fp.newPath];
    if (original === undefined) {
      throw new PatchPolicyError("patch_does_not_apply", `file not found in pinned set: ${fp.newPath}`);
    }
    const endsWithNewline = original.endsWith("\n") || original === "";
    const origLines = original === "" ? [] : original.replace(/\n$/, "").split("\n");
    const result: string[] = [];
    let cursor = 0; // index into origLines already copied
    for (const hunk of fp.hunks) {
      const startIdx = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
      if (startIdx < cursor || startIdx > origLines.length) {
        throw new PatchPolicyError("patch_does_not_apply", `hunk out of range in ${fp.newPath}`);
      }
      while (cursor < startIdx) {
        result.push(origLines[cursor]);
        cursor++;
      }
      for (const line of hunk.lines) {
        const tag = line[0];
        const content = line.slice(1);
        if (tag === "\\") continue;
        if (tag === " ") {
          if (origLines[cursor] !== content) {
            throw new PatchPolicyError(
              "patch_does_not_apply",
              `context mismatch in ${fp.newPath} at line ${cursor + 1}`
            );
          }
          result.push(content);
          cursor++;
        } else if (tag === "-") {
          if (origLines[cursor] !== content) {
            throw new PatchPolicyError(
              "patch_does_not_apply",
              `removed-line mismatch in ${fp.newPath} at line ${cursor + 1}`
            );
          }
          cursor++;
        } else if (tag === "+") {
          result.push(content);
        }
      }
    }
    while (cursor < origLines.length) {
      result.push(origLines[cursor]);
      cursor++;
    }
    out[fp.newPath] = result.join("\n") + (endsWithNewline && result.length > 0 ? "\n" : "");
  }
  return out;
}

export function patchHash(patch: string): string {
  return sha256(patch);
}

export function filesHash(files: Record<string, string>): string {
  const paths = Object.keys(files).sort();
  const h = createHash("sha256");
  for (const p of paths) {
    h.update(p);
    h.update("\0");
    h.update(files[p]);
    h.update("\0");
  }
  return h.digest("hex");
}
