import { describe, expect, it } from "vitest";
import {
  canAcceptSubmission,
  statusAfterReproCheck,
  statusAfterVerdict,
  statusWhileVerifying
} from "@/lib/status";

describe("status machine", () => {
  it("failure opens only when the repro fails on base", () => {
    expect(statusAfterReproCheck(true)).toBe("open");
    expect(statusAfterReproCheck(false)).toBe("needs_repro");
  });

  it("solved only on a passed verdict; never downgrades solved on a later failure", () => {
    expect(statusAfterVerdict("verifying", true)).toBe("solved");
    expect(statusAfterVerdict("verifying", false)).toBe("open");
    expect(statusAfterVerdict("solved", false)).toBe("solved");
    expect(statusAfterVerdict("closed", true)).toBe("closed");
  });

  it("verifying only from open; solved is not downgraded while verifying a new attempt", () => {
    expect(statusWhileVerifying("open")).toBe("verifying");
    expect(statusWhileVerifying("solved")).toBe("solved");
    expect(statusWhileVerifying("needs_repro")).toBe("needs_repro");
  });

  it("submissions accepted only for open/verifying/solved", () => {
    expect(canAcceptSubmission("needs_repro")).toBe(false);
    expect(canAcceptSubmission("closed")).toBe(false);
    expect(canAcceptSubmission("open")).toBe(true);
    expect(canAcceptSubmission("solved")).toBe(true);
  });
});
