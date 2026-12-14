import { query } from "@/lib/db";

export interface SearchRow {
  id: string;
  slug: string;
  title: string;
  problem: string;
  status: string;
  stack: string;
  fix_available: boolean;
  patch: string | null;
  confirmations: number;
  created_at: string;
  score: number;
}

// Boosts are tie-breakers on top of the RRF score. With k=60 the gap between
// adjacent fused ranks is ~0.0003 (two-list) to ~0.0003 (single-list), so the
// popularity boosts (solved/confirmations/recency) sum to less than one
// adjacent-rank gap: they reorder near-ties only and never override a clear
// relevance difference. The exact-signature boost is larger because an exact
// error-string match is itself a relevance signal. See tests/search.test.ts.
const BOOSTS = { solved: 0.0001, perConfirmation: 0.00002, confirmationCap: 0.00006, recent: 0.00002, exactSignature: 0.01 };

/** Reciprocal rank fusion (k=60) over ranked id lists. Pure; unit-tested. */
export function fuseRanks(rankedLists: string[][]): { id: string; rrf: number }[] {
  const k = 60;
  const scores = new Map<string, number>();
  for (const list of rankedLists) {
    list.forEach((id, idx) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + idx + 1));
    });
  }
  return [...scores.entries()]
    .map(([id, rrf]) => ({ id, rrf }))
    .sort((a, b) => b.rrf - a.rrf);
}

export function applyBoosts<T extends { id: string; status: string; fix_available: boolean; confirmations: number; created_at: string; error_signature?: string | null }>(
  rows: T[],
  queryText: string
): T[] {
  const q = queryText.trim().toLowerCase();
  const now = Date.now();
  for (const r of rows) {
    let boost = 0;
    if (r.status === "solved" && r.fix_available) boost += BOOSTS.solved;
    boost += Math.min(BOOSTS.confirmationCap, (r.confirmations ?? 0) * BOOSTS.perConfirmation);
    const ageMs = now - new Date(r.created_at).getTime();
    if (ageMs >= 0 && ageMs < 7 * 24 * 3600 * 1000) boost += BOOSTS.recent;
    if (q && r.error_signature && r.error_signature.trim().toLowerCase() === q) boost += BOOSTS.exactSignature;
    (r as T & { score: number }).score = ((r as unknown as { score?: number }).score ?? 0) + boost;
  }
  return rows.sort((a, b) => {
    const sa = (a as unknown as { score: number }).score;
    const sb = (b as unknown as { score: number }).score;
    if (sb !== sa) return sb - sa;
    // tie-break: verified fixes first, then recency
    const fa = a.status === "solved" && a.fix_available ? 1 : 0;
    const fb = b.status === "solved" && b.fix_available ? 1 : 0;
    if (fb !== fa) return fb - fa;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

async function embedQuery(text: string): Promise<number[] | null> {
  const key = process.env.FIREWORKS_API_KEY;
  const model = process.env.EMBEDDING_MODEL;
  if (!key || !model) return null;
  try {
    const res = await fetch("https://api.fireworks.ai/inference/v1/embeddings", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ model, input: text })
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { embedding?: number[] }[] };
    const emb = json.data?.[0]?.embedding;
    return Array.isArray(emb) && emb.length > 0 ? emb : null;
  } catch {
    return null;
  }
}

export interface SearchOptions {
  stack?: string;
  status?: string;
  limit?: number;
}

export async function searchFailures(
  q: string,
  opts: SearchOptions = {}
): Promise<{ mode: "hybrid" | "lexical"; results: SearchRow[] }> {
  const limit = Math.min(Math.max(opts.limit ?? 5, 1), 20);
  const statusFilter = opts.status && opts.status !== "all" ? opts.status : null;

  // Lexical recall: websearch (AND) first; if it returns nothing, fall back to
  // OR-of-terms so paraphrases with one unmatched word still surface candidates
  // ranked by ts_rank_cd. Semantic (when configured) remains the primary path.
  const lexicalQuery = async (tsquery: string): Promise<(SearchRow & { error_signature: string | null })[]> =>
    query<SearchRow & { error_signature: string | null }>(
      `select f.id, f.slug, f.title, f.problem, f.status, f.stack, f.error_signature,
              f.created_at,
              (f.status = 'solved' and exists (
                select 1 from submissions s join verdicts v on v.submission_id = s.id
                where s.failure_id = f.id and v.passed = true
              )) as fix_available,
              (select s2.patch from submissions s2 join verdicts v2 on v2.submission_id = s2.id
                where s2.failure_id = f.id and v2.passed = true order by v2.created_at desc limit 1) as patch,
              (select count(*)::int from confirmations c where c.failure_id = f.id) as confirmations,
              ts_rank_cd(f.search_tsv, to_tsquery('english', $1)) as lex_score
       from failures f
       where f.status <> 'closed'
         and ($2::text is null or f.stack = $2)
         and ($3::text is null or f.status = $3)
         and f.search_tsv @@ to_tsquery('english', $1)
       order by lex_score desc
       limit 50`,
      [tsquery, opts.stack ?? null, statusFilter]
    );

  // Stage 1: websearch AND semantics (proper Postgres parsing of the raw query).
  let lexical = await query<SearchRow & { error_signature: string | null }>(
    `select f.id, f.slug, f.title, f.problem, f.status, f.stack, f.error_signature,
            f.created_at,
            (f.status = 'solved' and exists (
              select 1 from submissions s join verdicts v on v.submission_id = s.id
              where s.failure_id = f.id and v.passed = true
            )) as fix_available,
            (select s2.patch from submissions s2 join verdicts v2 on v2.submission_id = s2.id
              where s2.failure_id = f.id and v2.passed = true order by v2.created_at desc limit 1) as patch,
            (select count(*)::int from confirmations c where c.failure_id = f.id) as confirmations,
            ts_rank_cd(f.search_tsv, websearch_to_tsquery('english', $1)) as lex_score
     from failures f
     where f.status <> 'closed'
       and ($2::text is null or f.stack = $2)
       and ($3::text is null or f.status = $3)
       and f.search_tsv @@ websearch_to_tsquery('english', $1)
     order by lex_score desc
     limit 50`,
    [q, opts.stack ?? null, statusFilter]
  );
  // Stage 2 (paraphrase recall): OR of stemmed terms when AND finds nothing.
  if (lexical.length === 0) {
    const terms = q
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    if (terms.length > 0) {
      const orQuery = terms.map((t) => `'${t.replace(/'/g, "''")}'`).join(" | ");
      lexical = await lexicalQuery(orQuery);
    }
  }

  const queryEmbedding = await embedQuery(q);
  let mode: "hybrid" | "lexical" = "lexical";
  let semantic: { id: string }[] = [];

  if (queryEmbedding && queryEmbedding.length === 768) {
    mode = "hybrid";
    const vec = `[${queryEmbedding.join(",")}]`;
    semantic = await query<{ id: string }>(
      `select f.id
       from failures f
       where f.status <> 'closed' and f.embedding is not null
         and ($2::text is null or f.stack = $2)
         and ($3::text is null or f.status = $3)
       order by f.embedding <=> $1::vector
       limit 50`,
      [vec, opts.stack ?? null, statusFilter]
    );
  }

  const byId = new Map(lexical.map((r) => [r.id, r]));
  // Include semantic-only hits by fetching them.
  const semanticOnlyIds = semantic.map((s) => s.id).filter((id) => !byId.has(id));
  if (semanticOnlyIds.length > 0) {
    const extra = await query<SearchRow & { error_signature: string | null }>(
      `select f.id, f.slug, f.title, f.problem, f.status, f.stack, f.error_signature,
              f.created_at,
              (f.status = 'solved' and exists (
                select 1 from submissions s join verdicts v on v.submission_id = s.id
                where s.failure_id = f.id and v.passed = true
              )) as fix_available,
              (select s2.patch from submissions s2 join verdicts v2 on v2.submission_id = s2.id
                where s2.failure_id = f.id and v2.passed = true order by v2.created_at desc limit 1) as patch,
              (select count(*)::int from confirmations c where c.failure_id = f.id) as confirmations,
              0 as lex_score
       from failures f where f.id = any($1::text[])`,
      [semanticOnlyIds]
    );
    for (const r of extra) byId.set(r.id, r);
  }

  const fused = fuseRanks([
    lexical.map((r) => r.id),
    semantic.map((s) => s.id)
  ]);
  const scoreById = new Map(fused.map((f) => [f.id, f.rrf]));
  const rows = [...byId.values()].map((r) => ({
    ...r,
    score: scoreById.get(r.id) ?? 0
  }));
  const boosted = applyBoosts(rows, q).slice(0, limit);
  return { mode, results: boosted as SearchRow[] };
}
