/** Failure status machine (data-retrieval.md §2). Pure transitions, unit-tested. */

export type FailureStatus = "needs_repro" | "open" | "verifying" | "solved" | "closed";

export const FAILURE_STATUSES: FailureStatus[] = ["needs_repro", "open", "verifying", "solved", "closed"];

export function isFailureStatus(value: string): value is FailureStatus {
  return (FAILURE_STATUSES as string[]).includes(value);
}

/** Where a failure goes after its repro check runs. */
export function statusAfterReproCheck(reproduced: boolean): FailureStatus {
  return reproduced ? "open" : "needs_repro";
}

/** Where a failure goes while a submission is being verified. */
export function statusWhileVerifying(current: FailureStatus): FailureStatus {
  if (current === "open") return "verifying";
  // solved stays solved-with-new-attempt flagged via submission rows; we do not
  // downgrade a published fix. needs_repro/closed reject submissions upstream.
  return current;
}

/** Where a failure goes after a verdict lands. Never downgrades solved. */
export function statusAfterVerdict(
  current: FailureStatus,
  verdictPassed: boolean
): FailureStatus {
  if (current === "closed") return "closed";
  if (verdictPassed) return "solved";
  if (current === "verifying") return "open";
  return current;
}

export function canAcceptSubmission(status: string): boolean {
  return status === "open" || status === "verifying" || status === "solved";
}
