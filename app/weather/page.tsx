import Link from "next/link";
import { query } from "@/lib/db";
import { CanaryEvidence, EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function WeatherPage() {
  let solved: Record<string, unknown>[] = [];
  let runs: Record<string, unknown>[] = [];
  try {
    solved = await query(
      `select f.id, f.slug, f.title, f.solved_at,
              (select count(*)::int from confirmations c where c.failure_id = f.id) as confirmations
       from failures f where f.status = 'solved' order by f.solved_at desc nulls last limit 50`
    );
    runs = await query(
      `select r.id, r.model_a, r.model_b, r.status, r.divergence, r.created_at,
              f.slug, f.title
       from canary_runs r
       join canary_suites cs on cs.id = r.suite_id
       join failures f on f.id = cs.failure_id
       order by r.created_at desc limit 20`
    );
  } catch {
    solved = [];
    runs = [];
  }

  const badge = (status: string) => {
    const styles: Record<string, string> = {
      stable: "border-success/40 text-success",
      drifting: "border-accent/50 text-accent",
      broken: "border-danger/50 text-danger",
      error: "border-border text-muted"
    };
    return styles[status] ?? "border-border text-muted";
  };

  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight text-text">Fix Weather</h1>
      <p className="mt-1 max-w-2xl text-[13px] text-muted">
        A verified fix is time-stamped, not eternal. Each solved failure carries a canary suite; running it against
        two model versions flags the fix <strong className="text-text">stable</strong>,{" "}
        <strong className="text-text">drifting</strong>, or <strong className="text-text">broken</strong> — with
        side-by-side evidence.
      </p>
      <p className="mt-2 max-w-2xl font-mono text-[11px] text-muted">
        Runs labelled LOCAL FIXTURE use deterministic stand-in responses (no model key) to exercise the classifier;
        live runs need FIREWORKS_API_KEY and are labelled by their real model ids.
      </p>

      <h2 className="mt-8 text-[15px] font-semibold text-text">Latest canary runs</h2>
      {runs.length === 0 ? (
        <div className="mt-3">
          <EmptyState title="No canary runs yet.">
            <p>
              {solved.length > 0
                ? "Solved fixes exist — run a canary suite (POST /api/v1/canaries/:id/runs) to populate this page."
                : "Solve a failure first, then attach a canary suite."}
            </p>
          </EmptyState>
        </div>
      ) : (
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {runs.map((r) => {
            const div = (r.divergence ?? {}) as Record<string, unknown>;
            return (
              <article key={String(r.id)} className="rounded-[10px] border border-border bg-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <Link href={`/f/${String(r.slug)}`} className="text-[14px] font-medium text-text hover:underline">
                    {String(r.title)}
                  </Link>
                  <span className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${badge(String(r.status))}`}>
                    {String(r.status)}
                  </span>
                </div>
                <p className="mt-1 font-mono text-[11px] text-muted">
                  {String(r.model_a)} vs {String(r.model_b)} · {new Date(String(r.created_at)).toLocaleString()}
                </p>
                <div className="mt-2">
                  <CanaryEvidence
                    divergence={div}
                    modelA={String(r.model_a)}
                    modelB={String(r.model_b)}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}

      <h2 className="mt-8 text-[15px] font-semibold text-text">Solved fixes</h2>
      {solved.length === 0 ? (
        <div className="mt-3">
          <EmptyState title="Nothing solved yet.">
            <p>When a patch passes all four checks, it appears here with its Weather status.</p>
          </EmptyState>
        </div>
      ) : (
        <ul className="mt-3 space-y-2">
          {solved.map((f) => (
            <li key={String(f.id)} className="rounded-[10px] border border-border bg-surface p-3">
              <Link href={`/f/${String(f.slug)}`} className="text-[14px] font-medium text-text hover:underline">
                {String(f.title)}
              </Link>
              <span className="ml-2 font-mono text-[11px] text-muted">
                solved {f.solved_at ? new Date(String(f.solved_at)).toLocaleString() : "—"} ·{" "}
                {String(f.confirmations ?? 0)} confirmations
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
