export function resolveDesktopE2ePhaseOutcome(input: {
  blocked?: string;
  evidenceError?: unknown;
  exitCode: number;
  expectsForcedTermination: boolean;
  forcedTermination: boolean;
  phase: string;
}): { failure?: unknown; status: "BLOCKED" | "EXPECTED_FORCE_TERMINATION" | "FAIL" | "PASS" };
