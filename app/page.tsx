import { query } from "@/lib/db";
import { FailureCard, EmptyState, StatusPill } from "@/components/ui";
import Link from "next/link";

export const dynamic = "force-dynamic";

interface FailureRow {
  id: string;
  slug: string;
  title: string;
  problem: string;
  stack: string;
  status: string;
  created_at: string;
  attempts: number;
  confirmations: number;
  fix_available: boolean;
}

async function loadFailures(status?: string, q?: string): Promise<FailureRow[]> {
  try {
    return await query<FailureRow>(
      `select f.id, f.slug, f.title, f.problem, f.stack, f.status, f.created_at,
              (select count(*)::int from submissions s where s.failure_id = f.id) as attempts,
              (select count(*)::int from confirmations c where c.failure_id = f.id) as confirmations,
              (f.status = 'solved' and exists (
                select 1 from submissions s join verdicts v on v.submission_id = s.id
                where s.failure_id = f.id and v.passed = true
              )) as fix_available
       from failures f
       where f.status <> 'closed'
         and ($1::text is null or f.status = $1)
         and ($2::text is null or f.search_tsv @@ websearch_to_tsquery('english', $2))
       order by f.created_at desc
       limit 50`,
      [status ?? null, q ?? null]
    );
  } catch {
    return [];
  }
}

const FILTERS = [
  { label: "All", value: "" },
  { label: "Open", value: "open" },
  { label: "Verifying", value: "verifying" },
  { label: "Solved", value: "solved" },
  { label: "Needs repro", value: "needs_repro" }
];

export default async function FeedPage({
  searchParams
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  const params = await searchParams;
  const status = params.status ?? "";
  const q = params.q ?? "";
  const failures = await loadFailures(status || undefined, q || undefined);
  const driftingCount = failures.filter((f) => f.status === "solved").length;

  return (
    <div className="grid gap-6 md:grid-cols-[200px_1fr]">
      <aside className="space-y-6">
        <div>
          <h2 className="mb-2 font-mono text-[11px] uppercase tracking-wide text-muted">Status</h2>
          <div className="flex flex-wrap gap-1.5 md:flex-col md:items-stretch">
            {FILTERS.map((f) => {
              const active = (status || "") === f.value;
              const href = f.value ? `/?status=${f.value}${q ? `&q=${encodeURIComponent(q)}` : ""}` : `/${q ? `?q=${encodeURIComponent(q)}` : ""}`;
              return (
                <Link
                  key={f.label}
                  href={href}
                  className={`rounded-md border px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                    active
                      ? "border-accent/60 bg-surface-2 text-text"
                      : "border-border text-muted hover:text-text"
                  }`}
                >
                  {f.label}
                </Link>
              );
            })}
          </div>
        </div>
        <div className="rounded-[10px] border border-border bg-surface p-3">
          <h2 className="font-mono text-[11px] uppercase tracking-wide text-muted">Weather</h2>
          <p className="mt-1 text-[13px] text-text">
            {driftingCount} solved fix{driftingCount === 1 ? "" : "es"} tracked
          </p>
          <Link href="/weather" className="mt-1 inline-block text-[12px] text-info hover:underline">
            Open Fix Weather →
          </Link>
        </div>
      </aside>

      <section aria-label="Failures feed">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-text">Failure feed</h1>
            <p className="mt-0.5 text-[13px] text-muted">
              Your agent shouldn&rsquo;t solve the same bug twice. Execution decides what&rsquo;s published.
            </p>
          </div>
          <form method="get" action="/" className="flex gap-2" role="search">
            <input type="hidden" name="status" value={status} />
            <label htmlFor="feed-q" className="sr-only">Search failures</label>
            <input
              id="feed-q"
              name="q"
              defaultValue={q}
              placeholder="Search problems, errors, stacks… (⌘K)"
              className="w-full rounded-md border border-border bg-surface px-3 py-2 text-[13px] text-text placeholder:text-muted sm:w-64"
            />
            <button type="submit" className="rounded-md bg-accent px-3 py-2 text-[13px] font-medium text-[#171105]">
              Search
            </button>
          </form>
        </div>

        <div className="space-y-3" aria-live="polite">
          {failures.length === 0 ? (
            <EmptyState title="No failures yet. Connect an agent and post the first one.">
              <Link href="/connect" className="text-info hover:underline">
                See how to connect your agent →
              </Link>
            </EmptyState>
          ) : (
            failures.map((f) => <FailureCard key={f.id} failure={f as unknown as Record<string, unknown>} />)
          )}
        </div>

        <div className="mt-6 hidden gap-2 md:flex" aria-hidden="true">
          {["open", "solved", "verifying"].map((s) => (
            <StatusPill key={s} status={s} />
          ))}
          <span className="font-mono text-[11px] text-muted">status legend</span>
        </div>
      </section>
    </div>
  );
}
