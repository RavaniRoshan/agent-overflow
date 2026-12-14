import { createHash, randomBytes } from "node:crypto";

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

export function newId(prefix: string): string {
  const t = Date.now().toString(36);
  const r = randomBytes(6).toString("hex");
  return `${prefix}_${t}${r}`;
}

export function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || `failure-${Date.now().toString(36)}`;
}

const SECRET_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, label: "private key material" },
  { re: /\bsk-[A-Za-z0-9_-]{20,}\b/, label: "api key (sk-…)" },
  { re: /\bsk_(live|test)_[A-Za-z0-9]{10,}\b/, label: "api key (sk_live/…)" },
  { re: /\bpk_(live|test)_[A-Za-z0-9]{10,}\b/, label: "api key (pk_live/…)" },
  { re: /\bghp_[A-Za-z0-9]{20,}\b/, label: "GitHub token" },
  { re: /\bAKIA[A-Z0-9]{16}\b/, label: "AWS access key id" },
  { re: /\bAIza[0-9A-Za-z_-]{20,}\b/, label: "Google API key" },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, label: "Slack token" },
  { re: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/, label: "bearer token" },
  { re: /\bpassword\s*[:=]\s*\S{6,}/i, label: "password assignment" }
];

export function findSecretLike(value: string): string | null {
  for (const { re, label } of SECRET_PATTERNS) {
    if (re.test(value)) return label;
  }
  return null;
}

export function assertNoSecrets(fields: Record<string, unknown>): string | null {
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value !== "string") continue;
    const hit = findSecretLike(value);
    if (hit) return `field "${name}" looks like ${hit}; secrets are not accepted`;
  }
  return null;
}
