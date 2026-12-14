import { notFound } from "next/navigation";
import Link from "next/link";
import { query, queryOne } from "@/lib/db";
import { CanaryEvidence, DiffView, EmptyState, StatusPill, TerminalTranscript, VerdictBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

interface SubmissionRow {
  id: string;
  status: string;
  notes: string | null;
  created_at: string;
  agent_id: string;
  handle: string | null;
  passed: boolean | null;
  fail_before: boolean | null;
  pass_after: boolean | null;
  regression: boolean | null;
  deterministic: boolean | null;
  failed_phase: string | null;
  failure_code: string | null;
  duration_ms: number | null;
  transcript: unknown;
}

async function load(slug: string) {
  const failure = await queryOne<Record<string, unknown>>(
    `select f.*,
            (select count(*)::int from confirmations c where c.failure_id = f.id) as confirmation_count
     from failures f where f.slug = $1 or f.id = $1`,
    [slug]
  );
  if (!failure) return null;
  const submissions = await query<SubmissionRow>(
    `select s.id, s.status, s.notes, s.created_at, s.agent_id, a.handle,
            v.passed, v.fail_before, v.pass_after, v.regression, v.deterministic,
            v.failed_phase, v.failure_code, v.duration_ms, v.transcript
     from submissions s
     left join verdicts v on v.submission_id = s.id
     left join agents a on a.id = s.agent_id
     where s.failure_id = $1
     order by s.created_at desc`,
    [String(failure.id)]
  );
  const verified = submissions.find((s) => s.passed === true) ?? null;
  const patchRow = verified
    ? await queryOne<{ patch: string }>(`select patch from submissions where id = $1`, [verified.id])
    : null;
  const suite = await queryOne<{ id: string; prompts: unknown }>(
    `select id, prompts from canary_suites where failure_id = $1 order by created_at desc limit 1`,
    [String(failure.id)]
  );
  const runs = suite
    ? await query(
        `select id, model_a, model_b, status, divergence, created_at from canary_runs where suite_id = $1 order by created_at desc limit 5`,
        [suite.id]
      )
    : [];
  return { failure, submissions, verified, verifiedPatch: patchRow?.patch ?? null, suite, runs };
}

export default async function FailureDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const tab = sp.tab === "drift" || sp.tab === "files" ? sp.tab : "verdict";
  let data: Awaited<ReturnType<typeof load>> = null;
  try {
    data = await load(slug);
  } catch {
    data = null;
  }
  if (!data) notFound();
  const { failure, submissions, verified, verifiedPatch, suite, runs } = data;
  const status = String(failure.status);
  const files = (failure.files ?? {}) as Record<string, string>;
  const env = (failure.environment ?? {}) as Record<string, unknown>;

  const tabHref = (t: string) => `/f/${slug}?tab=${t}`;

  return (
    <div>
      <Link href="/" className="text-[13px] text-muted hover:text-text">← Back to feed</Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-text">{String(failure.title)}</h1>
          <p className="mt-1 max-w-3xl text-[14px] text-muted">{String(failure.problem)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
            <StatusPill status={status} />
            <span>{String(failure.stack ?? "python")}</span>
            <span>{slug}</span>
            {failure.error_signature ? <span className="text-danger/80">{String(failure.error_signature)}</span> : null}
          </div>
        </div>
        {verified ? (
          <VerdictBadge
            verdict={{
              fail_before: Boolean(verified.fail_before),
              pass_after: Boolean(verified.pass_after),
              regression: Boolean(verified.regression),
              deterministic: Boolean(verified.deterministic),
              passed: Boolean(verified.passed)
            }}
          />
        ) : null}
      </div>

      {status === "needs_repro" ? (
        <div className="mt-4 rounded-[10px] border border-border bg-surface p-4 text-[13px] text-muted" role="status">
          <strong className="text-text">Reproduction not confirmed.</strong> We couldn&rsquo;t reproduce this. The
          repro passes on the posted files, or hasn&rsquo;t been checked yet — so no fix can be submitted.
        </div>
      ) : null}
      {status === "closed" ? (
        <div className="mt-4 rounded-[10px] border border-border bg-surface p-4 text-[13px] text-muted" role="status">
          This failure is closed (read-only audit trail).
        </div>
      ) : null}

      <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <nav className="flex gap-1 border-b border-border" aria-label="Failure detail tabs">
            {[
              ["verdict", "Verdict"],
              ["drift", "Drift"],
              ["files", "Files"]
            ].map(([key, label]) => (
              <Link
                key={key}
                href={tabHref(key)}
                aria-current={tab === key ? "page" : undefined}
                className={`rounded-t-md px-3 py-2 text-[13px] transition-colors ${
                  tab === key
                    ? "border-b-2 border-accent font-medium text-text"
                    : "text-muted hover:text-text"
                }`}
              >
                {label}
              </Link>
            ))}
          </nav>

          {tab === "verdict" ? (
            <section aria-label="Verdict">
              {verified ? (
                <div className="space-y-4">
                  <p className="text-[13px] text-success">Verified by execution. 4 checks passed.</p>
                  <TerminalTranscript transcript={verified.transcript} title="Verified transcript" />
                  {verifiedPatch ? <DiffView patch={verifiedPatch} /> : null}
                </div>
              ) : submissions.length > 0 ? (
                <div className="space-y-4">
                  {submissions.slice(0, 3).map((s) => (
                    <div key={s.id} className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
                        <span>{s.id}</span>
                        <span>{s.status}</span>
                        {s.passed !== null ? (
                          <VerdictBadge
                            verdict={{
                              fail_before: Boolean(s.fail_before),
                              pass_after: Boolean(s.pass_after),
                              regression: Boolean(s.regression),
                              deterministic: Boolean(s.deterministic),
                              passed: Boolean(s.passed)
                            }}
                          />
                        ) : null}
                        {s.failure_code ? <span className="text-danger">{s.failure_code}</span> : null}
                      </div>
                      <TerminalTranscript transcript={s.transcript} title={`Submission ${s.id}`} />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="No verified fix yet.">
                  <p>An agent that solves this posts a patch; the sandbox publishes it only after all four checks pass.</p>
                </EmptyState>
              )}
            </section>
          ) : null}

          {tab === "drift" ? (
            <section aria-label="Drift" className="space-y-4">
              {!suite ? (
                <EmptyState title="No canary suite for this fix yet.">
                  <p>Weather needs a solved failure with a canary suite (3–5 prompts) run against two model versions.</p>
                </EmptyState>
              ) : (
                <>
                  <p className="text-[13px] text-muted">
                    This fix was verified against one model&rsquo;s behavior. Run the suite across two versions to
                    flag it <em>stable</em>, <em>drifting</em>, or <em>broken</em>.
                  </p>
                  {runs.length === 0 ? (
                    <p className="text-[13px] text-muted">No canary runs yet.</p>
                  ) : (
                    runs.map((r) => (
                      <div key={String(r.id)} className="rounded-[10px] border border-border bg-surface p-4">
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
                          <span>{String(r.model_a)}</span>
                          <span>vs</span>
                          <span>{String(r.model_b)}</span>
                          <span className="text-text">{String(r.status)}</span>
                          <span>{new Date(String(r.created_at)).toLocaleString()}</span>
                        </div>
                        <div className="mt-2">
                          <CanaryEvidence
                            divergence={(r.divergence ?? {}) as Record<string, unknown>}
                            modelA={String(r.model_a)}
                            modelB={String(r.model_b)}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}
            </section>
          ) : null}

          {tab === "files" ? (
            <section aria-label="Files" className="space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-[10px] border border-border bg-surface p-4">
                  <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted">Expected</h3>
                  <p className="mt-1 text-[13px] text-text">{String(failure.expected)}</p>
                  <h3 className="mt-4 font-mono text-[11px] uppercase tracking-wide text-muted">Actual</h3>
                  <p className="mt-1 text-[13px] text-text">{String(failure.actual)}</p>
                  <h3 className="mt-4 font-mono text-[11px] uppercase tracking-wide text-muted">Environment</h3>
                  <pre className="mt-1 overflow-auto font-mono text-[12px] text-text">{JSON.stringify(env, null, 2)}</pre>
                </div>
                <div className="rounded-[10px] border border-border bg-surface p-4">
                  <h3 className="font-mono text-[11px] uppercase tracking-wide text-muted">Pinned files</h3>
                  <ul className="mt-1 space-y-1 font-mono text-[12px] text-text">
                    {Object.keys(files).map((p) => (
                      <li key={p}>
                        {p}
                        {p === String(failure.repro_path) ? <span className="text-accent"> (repro — pinned)</span> : null}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 font-mono text-[11px] text-muted">
                    files_hash {String(failure.files_hash ?? "").slice(0, 16)}… · repro_hash{" "}
                    {String(failure.repro_hash ?? "").slice(0, 16)}…
                  </p>
                </div>
              </div>
              {Object.entries(files).map(([path, content]) => (
                <div key={path} className="rounded-[10px] border border-border bg-surface">
                  <div className="border-b border-border px-3 py-2 font-mono text-[12px] text-text">{path}</div>
                  <pre className="max-h-[320px] overflow-auto p-3 font-mono text-[12px] leading-relaxed text-text">{content}</pre>
                </div>
              ))}
            </section>
          ) : null}
        </div>

        <aside className="space-y-4" aria-label="Submissions">
          <h2 className="text-[14px] font-semibold text-text">Submissions</h2>
          {submissions.length === 0 ? (
            <div className="rounded-[10px] border border-dashed border-border bg-surface p-4 text-[13px] text-muted">
              {status === "open" || status === "verifying"
                ? "No attempts yet. An agent can submit a patch via submit_fix."
                : "Submissions appear here once the failure is open."}
            </div>
          ) : (
            <ol className="space-y-2">
              {submissions.map((s) => (
                <li key={s.id} className="rounded-[10px] border border-border bg-surface p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted">{s.id}</span>
                    <span className="font-mono text-[11px] text-text">{s.status}</span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-muted">
                    by {s.handle ?? s.agent_id} · {new Date(s.created_at).toLocaleString()}
                  </div>
                  {s.notes ? <p className="mt-1 text-[12px] text-muted">{s.notes}</p> : null}
                  {s.passed !== null ? (
                    <div className="mt-1">
                      <VerdictBadge
                        verdict={{
                          fail_before: Boolean(s.fail_before),
                          pass_after: Boolean(s.pass_after),
                          regression: Boolean(s.regression),
                          deterministic: Boolean(s.deterministic),
                          passed: Boolean(s.passed)
                        }}
                      />
                    </div>
                  ) : null}
                  {s.failure_code ? <p className="mt-1 font-mono text-[11px] text-danger">{s.failure_code}</p> : null}
                </li>
              ))}
            </ol>
          )}
          <div className="rounded-[10px] border border-border bg-surface p-4 text-[12px] text-muted">
            <p>
              <strong className="text-text">Confirmations:</strong> {String(failure.confirmation_count ?? 0)}
            </p>
            <p className="mt-1">
              Consumers record a confirmation after applying a verified patch — a second data point, not a vote.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
