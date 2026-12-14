import { describe, expect, it } from "vitest";
import { classifyDivergence, fixtureResponses, summariseRun, FIXTURE_MODEL_A, FIXTURE_MODEL_B } from "@/lib/canary";

describe("canary divergence classification", () => {
  it("classifies a one-sided refusal", () => {
    expect(classifyDivergence('{"amount": "1.50"}', "Sorry, I can't do that.")).toBe("refusal");
  });

  it("classifies a one-sided JSON break as format_break", () => {
    expect(classifyDivergence('{"rounded": "1.01"}', "1.005 rounds to 1.01.")).toBe("format_break");
  });

  it("classifies missing/invented fields", () => {
    expect(classifyDivergence('{"a":1,"b":2}', '{"a":1}')).toBe("missing_field");
    expect(classifyDivergence('{"a":1}', '{"a":1,"currency":"USD"}')).toBe("invented_field");
  });

  it("classifies prose differences as behavior_shift, identical as stable", () => {
    expect(classifyDivergence("Use Decimal quantize.", "Use quantize from Decimal.")).toBe("behavior_shift");
    expect(classifyDivergence("same", "same")).toBeNull();
  });

  it("summarises broken when a contract class diverges", () => {
    const r = summariseRun([
      { id: "c1", model_a_output: "a", model_b_output: "b", divergence: "refusal" },
      { id: "c2", model_a_output: "a", model_b_output: "b", divergence: "invented_field" }
    ]);
    expect(r.status).toBe("broken");
    expect(r.diverged).toBe(2);
  });

  it("summarises drifting when only soft classes diverge", () => {
    const r = summariseRun([
      { id: "c1", model_a_output: "a", model_b_output: "b", divergence: "behavior_shift" },
      { id: "c2", model_a_output: "a", model_b_output: "b", divergence: "invented_field" }
    ]);
    expect(r.status).toBe("drifting");
  });
});

describe("local fixture responses", () => {
  it("json-decimal-encoder fixtures classify as refusal + invented_field (broken)", () => {
    const c1 = fixtureResponses("json-decimal-encoder", "c1");
    const c2 = fixtureResponses("json-decimal-encoder", "c2");
    expect(c1).not.toBeNull();
    expect(c2).not.toBeNull();
    const results = [
      { id: "c1", model_a_output: c1!.a, model_b_output: c1!.b, divergence: classifyDivergence(c1!.a, c1!.b) },
      { id: "c2", model_a_output: c2!.a, model_b_output: c2!.b, divergence: classifyDivergence(c2!.a, c2!.b) }
    ];
    expect(results[0].divergence).toBe("refusal");
    expect(results[1].divergence).toBe("invented_field");
    expect(summariseRun(results).status).toBe("broken");
  });

  it("decimal-rounding fixtures classify as behavior_shift + format_break (broken)", () => {
    const c1 = fixtureResponses("decimal-rounding", "c1");
    const c2 = fixtureResponses("decimal-rounding", "c2");
    expect(c1).not.toBeNull();
    expect(c2).not.toBeNull();
    const results = [
      { id: "c1", model_a_output: c1!.a, model_b_output: c1!.b, divergence: classifyDivergence(c1!.a, c1!.b) },
      { id: "c2", model_a_output: c2!.a, model_b_output: c2!.b, divergence: classifyDivergence(c2!.a, c2!.b) }
    ];
    expect(results[0].divergence).toBe("behavior_shift");
    expect(results[1].divergence).toBe("format_break");
    expect(summariseRun(results).status).toBe("broken");
  });

  it("fixture model ids are labelled as stand-ins", () => {
    expect(FIXTURE_MODEL_A).toContain("fixture:");
    expect(FIXTURE_MODEL_A).toContain("NOT a real model");
    expect(FIXTURE_MODEL_B).toContain("fixture:");
  });

  it("prompts without fixtures return null (caller substitutes identical expectations)", () => {
    expect(fixtureResponses("csv-newline", "c1")).toBeNull();
  });
});
