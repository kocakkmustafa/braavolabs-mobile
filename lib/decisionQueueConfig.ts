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

// BIL-05: show the platform's redacted approval frame (approval-frame.v1,
// platform #793, itself behind APPROVAL_FRAMES) instead of the synthetic card.
// Keep OFF until the founder passes the real-device steps in the BIL-05 receipt.
export const APPROVAL_FRAMES =
  process.env.EXPO_PUBLIC_APPROVAL_FRAMES === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

// MAL-02 (BRA-426): before a manual run, show the server's cost limit (platform #792, itself behind
// RUN_COST_CONSENT) and send the person's exact approval with the start. Keep OFF until the founder passes
// the real-device steps in the MAL-02 mobile receipt and the server flag is on.
export const RUN_COST_CONSENT_PHONE = process.env.EXPO_PUBLIC_RUN_COST_CONSENT === "1";

// EK1-08 (BRA-445): the "Playbooks" list and "Save as playbook" on a finished run (platform PLAYBOOK_CAPTURE).
// While `false` nothing is drawn and nothing is sent. Keep OFF until the server flag is on and the real-device
// steps in docs/playbooks.md have passed.
export const PLAYBOOKS_PHONE = process.env.EXPO_PUBLIC_PLAYBOOKS === "1";
