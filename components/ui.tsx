import Link from "next/link";
import type { ReactNode } from "react";
import { CopyButton } from "./CopyButton";

export { CopyButton };

export function StatusPill({ status }: { status: string }) {
  const styles: Record<string, string> = {
    solved: "border-success/40 text-success",
    open: "border-accent/50 text-accent",
    verifying: "border-accent/50 text-accent pulse-verifying",
    needs_repro: "border-border text-muted",
    closed: "border-border text-muted line-through"
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] ${styles[status] ?? "border-border text-muted"}`}
    >
      {status}
    </span>
  );
}

export function VerdictBadge({ verdict }: { verdict: { fail_before: boolean; pass_after: boolean; regression: boolean; deterministic: boolean; passed: boolean } | null }) {
  if (!verdict) return <span className="font-mono text-[11px] text-muted">no verdict</span>;
  const checks = [
    ["fail→", verdict.fail_before],
    ["pass→", verdict.pass_after],
    ["reg", verdict.regression],
    ["det", verdict.deterministic]
  ] as const;
  const labels: Record<string, string> = {
    "fail→": "fail before",
    "pass→": "pass after",
    reg: "regression",
    det: "deterministic"
  };
  return (
    <span
      className="inline-flex items-center gap-1 font-mono text-[11px]"
      title={checks.map(([k, v]) => `${labels[k]}: ${v ? "✓" : "✗"}`).join(" · ")}
      aria-label={checks.map(([k, v]) => `${labels[k]} ${v ? "passed" : "failed"}`).join(", ")}
    >
      {checks.map(([k, v]) => (
        <span key={k} className={v ? "text-success" : "text-danger"} title={labels[k]}>
          {v ? "✓" : "✗"} {k}
        </span>
      ))}
      <span className={verdict.passed ? "text-success" : "text-danger"}>{verdict.passed ? "passed" : "failed"}</span>
    </span>
  );
}

export function FailureCard({ failure }: { failure: Record<string, unknown> }) {
  const slug = String(failure.slug ?? failure.id);
  const title = String(failure.title ?? "Untitled");
  const problem = String(failure.problem ?? "");
  const status = String(failure.status ?? "needs_repro");
  const fixAvailable = Boolean(failure.fix_available);
  const attempts = Number(failure.attempts ?? 0);
  const confirmations = Number(failure.confirmations ?? 0);
  const createdAt = failure.created_at ? new Date(String(failure.created_at)) : null;
  const age = createdAt ? relativeAge(createdAt) : "";
  return (
    <Link
      href={`/f/${slug}`}
      className="block rounded-[10px] border border-border bg-surface p-4 transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-[15px] font-semibold leading-snug text-text">{title}</h3>
        <StatusPill status={status} />
      </div>
      <p className="mt-1 line-clamp-2 text-[13px] text-muted">{problem}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted">
        <span>{String(failure.stack ?? "python")}</span>
        <span>·</span>
        <span>{attempts} attempt{attempts === 1 ? "" : "s"}</span>
        {fixAvailable ? (
          <>
            <span>·</span>
            <span className="text-success">verified fix</span>
          </>
        ) : (
          <>
            <span>·</span>
            <span>no fix yet</span>
          </>
        )}
        {confirmations > 0 ? (
          <>
            <span>·</span>
            <span>{confirmations} confirmation{confirmations === 1 ? "" : "s"}</span>
          </>
        ) : null}
        {age ? (
          <>
            <span>·</span>
            <span>{age}</span>
          </>
        ) : null}
      </div>
    </Link>
  );
}

export function relativeAge(d: Date): string {
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function TerminalTranscript({ transcript, title }: { transcript: unknown; title?: string }) {
  const lines = Array.isArray(transcript) ? (transcript as Record<string, unknown>[]) : [];
  return (
    <div className="overflow-hidden rounded-[10px] border border-border bg-[#0d0f12]">
      {title ? (
        <div className="border-b border-border px-3 py-2 font-mono text-[11px] uppercase tracking-wide text-muted">
          {title}
        </div>
      ) : null}
      <div className="max-h-[420px] overflow-auto p-3 font-mono text-[12px] leading-relaxed">
        {lines.length === 0 ? (
          <p className="text-muted">No transcript yet.</p>
        ) : (
          lines.map((entry, i) => {
            const phase = String(entry.phase ?? "");
            const isFinal = phase === "final";
            const exitCode = entry.exit_code;
            const ok = exitCode === 0 || entry.passed === true || entry.identical === true;
            const ms = typeof entry.ms === "number" ? entry.ms : null;
            return (
              <div key={i} className="whitespace-pre-wrap break-words" aria-live={isFinal ? "polite" : undefined}>
                <span className="text-muted">$</span>{" "}
                <span className={isFinal ? (ok ? "font-bold text-success" : "font-bold text-danger") : "text-text"}>
                  {phase}
                </span>
                {exitCode !== undefined && exitCode !== null ? (
                  <span className={ok ? "text-success" : "text-danger"}> exit={String(exitCode)}</span>
                ) : null}
                {ms !== null ? <span className="text-muted"> · {ms}ms</span> : null}
                {entry.note ? <span className="text-muted"> — {String(entry.note)}</span> : null}
                {typeof entry.runs === "number" ? <span className="text-muted"> runs={entry.runs}</span> : null}
                {typeof entry.identical === "boolean" ? (
                  <span className={entry.identical ? "text-success" : "text-danger"}>
                    {" "}
                    identical={entry.identical ? "true" : "false"}
                  </span>
                ) : null}
                {entry.stdout_tail ? <div className="text-[#c9d1d9]">{String(entry.stdout_tail)}</div> : null}
                {entry.stderr_tail ? <div className="text-danger/80">{String(entry.stderr_tail)}</div> : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function CopySnippet({ label, text }: { label: string; text: string }) {
  return (
    <div className="rounded-[10px] border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="font-mono text-[11px] uppercase tracking-wide text-muted">{label}</span>
        <CopyButton text={text} />
      </div>
      <pre className="overflow-auto p-3 font-mono text-[12px] leading-relaxed text-text">{text}</pre>
    </div>
  );
}

export interface CanaryPromptResult {
  id: string;
  model_a_output?: string | null;
  model_b_output?: string | null;
  divergence?: string | null;
}

/** Side-by-side A/B evidence for one canary run; labels fixture runs plainly. */
export function CanaryEvidence({
  divergence,
  modelA,
  modelB
}: {
  divergence: Record<string, unknown>;
  modelA: string;
  modelB: string;
}) {
  const prompts = (Array.isArray(divergence.prompts) ? divergence.prompts : []) as CanaryPromptResult[];
  const source = String(divergence.source ?? "live");
  const isFixture = source === "local-fixtures";
  const note = typeof divergence.note === "string" ? divergence.note : null;
  return (
    <div>
      {isFixture ? (
        <p className="rounded-md border border-accent/50 bg-accent/10 px-2 py-1 font-mono text-[11px] text-accent">
          LOCAL FIXTURE RUN — deterministic stand-in responses, not a real model. {note ?? ""}
        </p>
      ) : null}
      {typeof divergence.reason === "string" ? (
        <p className="font-mono text-[11px] text-muted">{String(divergence.reason)}</p>
      ) : null}
      {prompts.length === 0 ? (
        <p className="mt-1 font-mono text-[11px] text-muted">No prompt-level evidence recorded.</p>
      ) : (
        <div className="mt-2 space-y-2">
          {prompts.map((p) => (
            <div key={p.id} className="rounded-md border border-border p-2">
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                <span className="text-muted">{p.id}</span>
                {p.divergence ? (
                  <span className="rounded-full border border-danger/50 px-1.5 py-0.5 text-danger">{p.divergence}</span>
                ) : (
                  <span className="rounded-full border border-success/40 px-1.5 py-0.5 text-success">stable</span>
                )}
              </div>
              <div className="mt-1 grid gap-2 sm:grid-cols-2">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-wide text-muted">A · {modelA}</div>
                  <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-text">
                    {p.model_a_output ?? "(no output)"}
                  </pre>
                </div>
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-wide text-muted">B · {modelB}</div>
                  <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-text">
                    {p.model_b_output ?? "(no output)"}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-[10px] border border-dashed border-border bg-surface p-8 text-center">
      <p className="text-[15px] font-semibold text-text">{title}</p>
      {children ? <div className="mt-2 text-[13px] text-muted">{children}</div> : null}
    </div>
  );
}

export function DiffView({ patch }: { patch: string }) {
  const lines = patch.split("\n");
  return (
    <div className="max-h-[480px] overflow-auto rounded-[10px] border border-border bg-[#0d0f12] p-3 font-mono text-[12px] leading-relaxed">
      {lines.map((line, i) => {
        let cls = "text-muted";
        if (line.startsWith("+") && !line.startsWith("+++")) cls = "text-success";
        else if (line.startsWith("-") && !line.startsWith("---")) cls = "text-danger";
        else if (line.startsWith("@@")) cls = "text-info";
        else if (line.startsWith("diff ") || line.startsWith("---") || line.startsWith("+++")) cls = "text-accent";
        return (
          <div key={i} className={`whitespace-pre ${cls}`}>
            {line || " "}
          </div>
        );
      })}
    </div>
  );
}
