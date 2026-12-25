/**
 * One phase's verdict. Evidence is read after the journey, so an evidence
 * failure never hides a failed journey, and never leaves a phase unrecorded.
 */
export function resolveDesktopE2ePhaseOutcome({
  blocked, evidenceError, exitCode, expectsForcedTermination, forcedTermination, phase
}) {
  const failed = (message) => new Error(message, evidenceError ? { cause: evidenceError } : undefined);
  if (blocked) return { failure: failed(blocked), status: "BLOCKED" };
  // An expected forced termination exits non-zero, so only its evidence can fail it.
  const journeyFailed = exitCode !== 0 && !forcedTermination;
  if (evidenceError && !(journeyFailed && !expectsForcedTermination)) {
    return { failure: evidenceError, status: "FAIL" };
  }
  if (journeyFailed) {
    return { failure: failed(`Desktop E2E phase ${phase} failed (${exitCode})`), status: "FAIL" };
  }
  return { status: forcedTermination ? "EXPECTED_FORCE_TERMINATION" : "PASS" };
}
