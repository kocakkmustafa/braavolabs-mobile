/**
 * BRA-241 PR-1 — what an approvals-queue card offers, by approval `type`. Pure: no react-native/i18n.
 *
 * Platform `ApprovalType`: SPEND · INPUT · EXTERNAL_CONTROL · HANDOFF · SANDBOX_ESCAPE.
 * - "decide": Approve / Deny (the card the queue always rendered).
 * - "answer": an agent `ask_user` question (INPUT). The operator's text is the answer (`note` on an
 *   APPROVED decision), so it needs a text field, not an Approve button.
 * - "open": a type this build does not know. The queue must not let the user decide what it cannot
 *   describe, so the card only opens the run.
 */
export type ApprovalCardKind = "decide" | "answer" | "open";

const DECIDE_TYPES: ReadonlySet<string> = new Set(["SPEND", "EXTERNAL_CONTROL", "HANDOFF", "SANDBOX_ESCAPE"]);

export function approvalCardKind(a: { type?: string | null }): ApprovalCardKind {
  const type = a.type;
  // No type at all = an older server payload (it only knew spend approvals): keep the old card.
  if (type === undefined || type === null || type === "") return "decide";
  if (type === "INPUT") return "answer";
  return DECIDE_TYPES.has(type) ? "decide" : "open";
}

/** Server limit for `note` on POST /approvals/{id}/decide (platform approval/router.ts: ≤ 4000). */
export const ANSWER_MAX_CHARS = 4000;

/** The used/limit counter appears from here (90% of the limit), so a long answer never hits the cap unseen. */
export const ANSWER_COUNTER_FROM = 3600;

/** "3700/4000" near the limit, null before it (no text, so no translation key). */
export function answerCounter(text: string): string | null {
  return text.length >= ANSWER_COUNTER_FROM ? `${text.length}/${ANSWER_MAX_CHARS}` : null;
}

export type AnswerCheck = { ok: true; note: string } | { ok: false; reason: "empty" | "too_long" };

export function checkAnswer(text: string): AnswerCheck {
  const note = text.trim();
  if (note.length === 0) return { ok: false, reason: "empty" };
  if (note.length > ANSWER_MAX_CHARS) return { ok: false, reason: "too_long" };
  return { ok: true, note };
}
