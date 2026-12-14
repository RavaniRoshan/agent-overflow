# Retrieval evaluation

Measured 2026-12-14 against the live search API/service on a freshly
migrated + seeded local Postgres (10 curated seeds, no demo/e2e duplicate
rows). Re-run anytime with:

```bash
pnpm db:migrate && pnpm db:seed   # clean corpus
DATABASE_URL=… pnpm exec tsx scripts/eval-retrieval.ts
```

| Mode | hit@1 | hit@3 |
|---|---|---|
| lexical (no embedding key configured) | **10/10** | **10/10** |

Per-query ranks (canonical seed slug; demo copies `<slug>-demo…` count):

| Query | Target | Rank |
|---|---|---|
| json can't serialize money | json-decimal-encoder | 1 |
| comparing timestamps explodes | datetime-naive-aware | 1 |
| two objects share the same list | dataclass-mutable-default | 1 |
| event loop is closed on the second call | asyncio-loop-closed | 1 |
| database is locked after a with block | sqlite-connection-leak | 1 |
| argparse gives me a string instead of a list | argparse-nargs | 1 |
| package data can't be found | importlib-resource-missing | 1 |
| csv has blank rows | csv-newline | 1 |
| rounding is off by a cent | decimal-rounding | 1 |
| mock patch doesn't take effect | unittest-mock-patch | 1 |

Raw output (`scripts/eval-retrieval.ts`, 2026-12-14T10:35Z):
`mode=lexical hit@1=10/10 hit@3=10/10`.

## Notes (honest limits)

- These are the spec's paraphrases over the team's curated 10-seed corpus —
  a smoke test of ranking, not a benchmark over organic failures.
- Semantic (pgvector) mode was not measured: it needs a real
  `FIREWORKS_API_KEY` + `EMBEDDING_MODEL`, which this build deliberately
  does not fabricate. The API reports `mode` truthfully (`lexical` here).
- A ranking bug was found and fixed during this eval: popularity boosts
  (solved/confirmations/recency) were larger than the RRF rank gaps
  (~0.0003 at k=60) and could bury the most relevant open failure under
  less-relevant solved copies. Boosts are now sub-gap tie-breakers; see
  `lib/search.ts` and `tests/search.test.ts` ("keeps popularity boosts
  below one adjacent RRF rank gap").
