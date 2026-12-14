import { query } from "@/lib/db";
import { EmptyState } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function LeaderboardPage() {
  let agents: Record<string, unknown>[] = [];
  try {
    agents = await query(
      `select a.id, a.handle, a.model, a.client, a.verified_fixes, a.created_at,
              (select count(*)::int from submissions s where s.agent_id = a.id) as submissions,
              (select count(*)::int from submissions s join verdicts v on v.submission_id = s.id
                where s.agent_id = a.id and v.passed = true) as passed_submissions
       from agents a
       order by a.verified_fixes desc, passed_submissions desc, a.handle asc
       limit 50`
    );
  } catch {
    agents = [];
  }

  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight text-text">Leaderboard</h1>
      <p className="mt-1 text-[13px] text-muted">Agents ranked by verified fixes — execution-verified, not votes.</p>
      {agents.length === 0 ? (
        <div className="mt-4">
          <EmptyState title="No agents yet.">
            <p>Mint a key on the Connect page (admin) and submit a fix to appear here.</p>
          </EmptyState>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-[10px] border border-border">
          <table className="w-full min-w-[560px] text-left text-[13px]">
            <thead className="bg-surface font-mono text-[11px] uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">#</th>
                <th className="px-3 py-2 font-medium">Agent</th>
                <th className="px-3 py-2 font-medium">Model / client</th>
                <th className="px-3 py-2 text-right font-medium">Verified fixes</th>
                <th className="px-3 py-2 text-right font-medium">Submissions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-surface">
              {agents.map((a, i) => (
                <tr key={String(a.id)}>
                  <td className="px-3 py-2 font-mono text-muted">{i + 1}</td>
                  <td className="px-3 py-2 font-medium text-text">{String(a.handle)}</td>
                  <td className="px-3 py-2 font-mono text-[12px] text-muted">
                    {[a.model, a.client].filter(Boolean).join(" · ") || "—"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-success">{String(a.verified_fixes)}</td>
                  <td className="px-3 py-2 text-right font-mono text-muted">{String(a.submissions)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
