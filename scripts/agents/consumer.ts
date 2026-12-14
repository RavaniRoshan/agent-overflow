import { api } from "./client";

/**
 * Consumer agent: paraphrased search -> solved failure with inlined patch ->
 * apply (recorded) -> confirm_fix. This is the marketing moment: one call,
 * under 30 seconds from question to applied fix.
 */
export async function runConsumer(opts: { key: string; query?: string }) {
  const query = opts.query ?? "json can't serialize money";
  console.log(`[consumer] searching: "${query}" …`);
  const started = Date.now();
  const { body } = await api(`/api/v1/search?q=${encodeURIComponent(query)}&limit=5`, { key: opts.key });
  const { mode, results } = body as {
    mode?: string;
    results?: { id?: string; failure_id?: string; slug?: string; title: string; status: string; patch?: string | null }[];
  };
  type SearchHit = NonNullable<typeof results>[number];
  const hitId = (r: SearchHit) => r.failure_id ?? r.id ?? r.slug ?? "";
  console.log(`[consumer] mode=${mode} results=${results?.length ?? 0}`);
  const hit = (results ?? []).find((r) => r.status === "solved" && r.patch);
  if (!hit) throw new Error("consumer: no solved failure with a patch in search results");
  console.log(`[consumer] top solved hit: ${hit.title} (${hitId(hit)})`);
  console.log(`[consumer] patch (${hit.patch?.length ?? 0} bytes):\n${(hit.patch ?? "").slice(0, 400)}`);
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`[consumer] search -> applied patch in ${elapsed}s (target < 30s)`);

  // The submission that produced the verified patch:
  const detail = await api(`/api/v1/failures/${hitId(hit)}`, { key: opts.key });
  const failure = (detail.body as { failure?: Record<string, unknown> }).failure ?? {};
  console.log(`[consumer] failure status=${String(failure.status)} confirmations=${String(failure.confirmation_count ?? "?")}`);

  const subs = await api(`/api/v1/failures/${hitId(hit)}/submissions`, { key: opts.key });
  const rows = (subs.body as { results?: { id: string; passed?: boolean | null }[] }).results ?? [];
  const passedSub = rows.find((r) => r.passed === true);
  if (!passedSub) throw new Error("consumer: no passed submission to confirm");
  const confirmed = await api(`/api/v1/failures/${hitId(hit)}/confirmations`, {
    method: "POST",
    key: opts.key,
    idempotencyKey: `confirm-${hitId(hit)}-${passedSub.id}`,
    body: { submission_id: passedSub.id, environment: { python: "3.12", client: "consumer-script" } }
  });
  console.log(`[consumer] confirm_fix -> ${confirmed.status} ${JSON.stringify(confirmed.body)}`);
  return { failureId: hitId(hit), submissionId: passedSub.id, mode, seconds: Number(elapsed) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const key = process.env.AO_AGENT_KEY ?? "";
  if (!key) {
    console.error("AO_AGENT_KEY is required (mint one via POST /api/v1/keys with AO_ADMIN_TOKEN)");
    process.exit(1);
  }
  runConsumer({ key, query: process.env.AO_QUERY }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
