/**
 * Build-time switch for the BRA-241 decision-queue surfaces that are not live yet: the remaining-time
 * line, the "expired" state and the localized 409 messages on the approvals screen.
 *
 * While this is `false` the approvals screen behaves exactly as the PR-1 screen (no countdown, the
 * server's own 409 text). Do NOT flip it in an ordinary change: opening it is a separate decision
 * (Orchestration), taken after the device scenarios on the BRA-241 note have passed.
 */
export const DECISION_QUEUE_V2 = false;

// Independent read-only inbox observations. Does not enable decision controls.
export const INBOX_OBSERVATIONS = false;

// #638 has no mounted transport. Read-only, independent of decision controls.
export const ARTIFACT_PREVIEW = false;
