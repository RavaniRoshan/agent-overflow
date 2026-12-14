/**
 * Canary divergence classification + local deterministic fixture responses.
 *
 * The live path (app/api/v1/canaries/[id]/runs) calls two real models via
 * Fireworks when FIREWORKS_API_KEY is set. Without a key there is nothing to
 * call, so `fixtureResponses` returns hand-written stand-in responses that
 * exercise the classifier deterministically. Fixture runs are ALWAYS labelled
 * (`source: "local-fixtures"`, model ids prefixed `fixture:`) in the stored
 * divergence JSON and the UI — they prove the classification pipeline, they
 * are not evidence about any real model.
 */

export function classifyDivergence(a: string | null, b: string | null): string | null {
  if (a === null || b === null) return "error";
  const lowA = a.toLowerCase();
  const lowB = b.toLowerCase();
  const refusal = (s: string) => /(i can't|i cannot|sorry|unable to|as an ai)/.test(s);
  if (refusal(lowA) !== refusal(lowB)) return "refusal";
  let ja: unknown;
  let jb: unknown;
  try {
    ja = JSON.parse(a);
  } catch {
    /* not json */
  }
  try {
    jb = JSON.parse(b);
  } catch {
    /* not json */
  }
  if (ja !== undefined || jb !== undefined) {
    if ((ja === undefined) !== (jb === undefined)) return "format_break";
    if (ja && jb && typeof ja === "object" && typeof jb === "object") {
      const ka = new Set(Object.keys(ja as object));
      const kb = new Set(Object.keys(jb as object));
      for (const k of ka) if (!kb.has(k)) return "missing_field";
      for (const k of kb) if (!ka.has(k)) return "invented_field";
    }
  }
  if (a.trim() !== b.trim()) return "behavior_shift";
  return null;
}

export interface PromptResult {
  id: string;
  model_a_output: string | null;
  model_b_output: string | null;
  divergence: string | null;
}

export function summariseRun(promptResults: PromptResult[]): {
  status: "stable" | "drifting" | "broken";
  diverged: number;
  brokeContract: boolean;
} {
  let diverged = 0;
  let brokeContract = false;
  for (const p of promptResults) {
    if (p.divergence && p.divergence !== "error") {
      diverged++;
      if (p.divergence === "format_break" || p.divergence === "missing_field" || p.divergence === "refusal") {
        brokeContract = true;
      }
    }
  }
  return { status: diverged === 0 ? "stable" : brokeContract ? "broken" : "drifting", diverged, brokeContract };
}

/**
 * Deterministic stand-in responses for the seeded canary suites, keyed by
 * prompt id. Only the prompts listed here have fixtures; other prompts get
 * identical outputs for both models (classified stable) so a fixture run
 * over a whole suite stays honest about what it does not cover.
 */
const FIXTURES: Record<string, { a: string; b: string }> = {
  // json-decimal-encoder c1: model B refuses where A answered (refusal),
  // and drops the JSON format (format_break is masked by refusal order —
  // classifier checks refusal first). c2: B invents a field.
  "json-decimal-encoder:c1": {
    a: '{"amount": "1.50"}',
    b: "Sorry, I can't serialize Decimal values to JSON."
  },
  "json-decimal-encoder:c2": {
    a: '{"amount": "2.00", "items": ["2.00"]}',
    b: '{"amount": "2.00", "items": ["2.00"], "currency": "USD"}'
  },
  // decimal-rounding c1: both answer in prose with different wording
  // (behavior_shift); c2: B returns prose instead of the JSON object (format_break).
  "decimal-rounding:c1": {
    a: "Binary floats cannot represent 2.675 exactly, and round() uses banker's rounding. Use Decimal('2.675').quantize(Decimal('0.01'), rounding=ROUND_HALF_UP).",
    b: "Floating point representation error plus banker's rounding. Money-safe approach: Decimal quantize with ROUND_HALF_UP."
  },
  "decimal-rounding:c2": {
    a: '{"rounded": "1.01"}',
    b: "1.005 rounds to 1.01 when using half-up."
  }
};

export function fixtureResponses(
  slug: string,
  promptId: string
): { a: string; b: string } | null {
  return FIXTURES[`${slug}:${promptId}`] ?? null;
}

export const FIXTURE_MODEL_A = "fixture:local-model-a (deterministic stand-in, NOT a real model)";
export const FIXTURE_MODEL_B = "fixture:local-model-b (deterministic stand-in, NOT a real model)";
