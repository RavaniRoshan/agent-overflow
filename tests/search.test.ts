import { describe, expect, it } from "vitest";
import { applyBoosts, fuseRanks } from "@/lib/search";

describe("RRF fusion", () => {
  it("fuses two ranked lists with k=60", () => {
    const fused = fuseRanks([
      ["a", "b", "c"],
      ["b", "a", "d"]
    ]);
    // a: 1/61 + 1/62; b: 1/62 + 1/61 — equal, order between them not asserted strictly.
    const scores = new Map(fused.map((f) => [f.id, f.rrf]));
    expect(scores.get("a")).toBeCloseTo(1 / 61 + 1 / 62, 10);
    expect(scores.get("b")).toBeCloseTo(1 / 61 + 1 / 62, 10);
    expect(scores.get("c")).toBeCloseTo(1 / 63, 10);
    expect(fused[0].id === "a" || fused[0].id === "b").toBe(true);
    expect(fused.map((f) => f.id)).toContain("d");
  });

  it("single list preserves order", () => {
    expect(fuseRanks([["x", "y", "z"]]).map((f) => f.id)).toEqual(["x", "y", "z"]);
  });

  it("empty lists fuse to empty", () => {
    expect(fuseRanks([[], []])).toEqual([]);
  });
});

describe("boosts", () => {
  const now = new Date().toISOString();
  const old = new Date(Date.now() - 30 * 86400_000).toISOString();

  it("boosts solved fixes and confirmations above open failures", () => {
    const rows = applyBoosts(
      [
        { id: "open1", status: "open", fix_available: false, confirmations: 0, created_at: now, score: 0.01, error_signature: null },
        { id: "solved1", status: "solved", fix_available: true, confirmations: 2, created_at: now, score: 0.01, error_signature: null }
      ],
      "anything"
    );
    expect(rows[0].id).toBe("solved1");
    const solved = rows.find((r) => r.id === "solved1") as unknown as { score: number };
    // base 0.01 + 0.20 solved + 0.10 confirmations + 0.05 recent
    expect(solved.score).toBeCloseTo(0.36, 10);
  });

  it("caps confirmation boost at +0.15", () => {
    const rows = applyBoosts(
      [
        {
          id: "x",
          status: "open",
          fix_available: false,
          confirmations: 99,
          created_at: old,
          score: 0,
          error_signature: null
        }
      ],
      "q"
    );
    expect((rows[0] as unknown as { score: number }).score).toBeCloseTo(0.15, 10);
  });

  it("exact error_signature match gets +0.25", () => {
    const rows = applyBoosts(
      [
        {
          id: "sig",
          status: "open",
          fix_available: false,
          confirmations: 0,
          created_at: old,
          score: 0,
          error_signature: "TypeError: boom"
        }
      ],
      "typeerror: boom"
    );
    expect((rows[0] as unknown as { score: number }).score).toBeCloseTo(0.25, 10);
  });
});
