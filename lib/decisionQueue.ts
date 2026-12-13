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

// ── BRA-241 PR-2: remaining time and 409 messages (shown only while DECISION_QUEUE_V2 is on) ──

/**
 * `server-expired`: the server says EXPIRED, so a decision is certain to fail (409).
 * `clock-expired`: only the device clock says `expiresAt` has passed. The clock may be off, so this
 * only warns; the decision stays open and the server has the last word (409 "Approval expired").
 */
export type ApprovalExpiry = { kind: "none" } | { kind: "active"; expiresAt: string } | { kind: "clock-expired" } | { kind: "server-expired" };

/**
 * When a waiting approval is rejected automatically. Legacy rows have no `expiresAt` (NULL): then
 * nothing is shown (the server's auto-reject still applies). Status EXPIRED is "server-expired"; a past
 * `expiresAt` alone is only "clock-expired" (a warning, never a reason to hide the decision buttons).
 */
export function approvalExpiry(a: { status?: string | null; expiresAt?: string | null }, now: number): ApprovalExpiry {
  if (a.status === "EXPIRED") return { kind: "server-expired" };
  const raw = a.expiresAt;
  if (typeof raw !== "string" || raw.length === 0) return { kind: "none" };
  const at = Date.parse(raw);
  if (Number.isNaN(at)) return { kind: "none" };
  return at <= now ? { kind: "clock-expired" } : { kind: "active", expiresAt: raw };
}

/** The card keeps its own clock: an active expiry whose time passed becomes clock-expired (never server-expired). */
export function refreshExpiry(expiry: ApprovalExpiry, now: number): ApprovalExpiry {
  if (expiry.kind !== "active") return expiry;
  const at = Date.parse(expiry.expiresAt);
  return Number.isNaN(at) || at > now ? expiry : { kind: "clock-expired" };
}

export type RemainingTime = { unit: "minutes" | "hours" | "days"; n: number };

/** Time left, rounded DOWN (never promises more than is left; at least 1 minute). null = nothing left or unreadable. */
export function remainingTime(expiresAt: string, now: number): RemainingTime | null {
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at) || at <= now) return null;
  const minutes = Math.floor((at - now) / 60_000);
  if (minutes < 60) return { unit: "minutes", n: Math.max(1, minutes) };
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return { unit: "hours", n: hours };
  return { unit: "days", n: Math.floor(hours / 24) };
}

const REMAINING_KEYS = { minutes: "time.inMinutes", hours: "time.inHours", days: "time.inDays" } as const;

export type ExpiryLabel =
  | { key: "approvals.expired" }
  | { key: "approvals.expiredProbably" }
  | { key: "approvals.expiresIn"; unitKey: (typeof REMAINING_KEYS)[RemainingTime["unit"]]; n: number };

/** What the card says about the expiry: the i18n key and its number (null = say nothing). The screen only translates it. */
export function expiryLabel(expiry: ApprovalExpiry, now: number): ExpiryLabel | null {
  if (expiry.kind === "server-expired") return { key: "approvals.expired" };
  if (expiry.kind === "clock-expired") return { key: "approvals.expiredProbably" };
  if (expiry.kind !== "active") return null;
  const left = remainingTime(expiry.expiresAt, now);
  // The clock passed expiresAt between the model and the label: warn, the server decides.
  return left ? { key: "approvals.expiresIn", unitKey: REMAINING_KEYS[left.unit], n: left.n } : { key: "approvals.expiredProbably" };
}

export type ExpiryStage = "none" | "days" | "hours" | "minutes" | "probably-expired" | "expired";

/** Which boundary of the countdown the card is in (the unit shown, then the warning, then server-expired). */
export function expiryStage(expiry: ApprovalExpiry, now: number): ExpiryStage {
  if (expiry.kind === "server-expired") return "expired";
  if (expiry.kind === "clock-expired") return "probably-expired";
  if (expiry.kind !== "active") return "none";
  const left = remainingTime(expiry.expiresAt, now);
  return left ? left.unit : "probably-expired";
}

/**
 * iOS VoiceOver has no live region: say the new label once when the stage changes. Never on the first
 * draw (prev null), never for the same stage (a ticking second), never for "none".
 */
export function expiryAnnouncement(prev: ExpiryStage | null, next: ExpiryStage, expiry: ApprovalExpiry, now: number): ExpiryLabel | null {
  if (prev === null || prev === next || next === "none") return null;
  return expiryLabel(expiry, now);
}

export type DecideFailureKind = "expired" | "decided" | "closed" | "run_stopped" | "other";

/** Platform approval/router.ts 409 messages (AppError), matched whole, case-insensitive. */
const DECIDE_409: ReadonlyMap<string, DecideFailureKind> = new Map([
  ["approval expired", "expired"],
  ["approval already decided", "decided"],
  ["approval was just decided by another admin", "decided"],
  ["approval was closed by the system (the run was stopped or the approval expired)", "closed"],
  ["run was stopped; the takeover was not started", "run_stopped"],
]);

export function decideFailureKind(e: unknown): DecideFailureKind {
  if (!e || typeof e !== "object") return "other";
  const { status, message } = e as { status?: unknown; message?: unknown };
  if (status !== 409 || typeof message !== "string") return "other";
  return DECIDE_409.get(message.trim().toLowerCase()) ?? "other";
}

const DECIDE_FAILURE_KEYS = {
  expired: "approvals.err.expired",
  decided: "approvals.err.decided",
  closed: "approvals.err.closed",
  run_stopped: "approvals.err.runStopped",
} as const;

export function decideFailureKey(kind: DecideFailureKind): (typeof DECIDE_FAILURE_KEYS)[Exclude<DecideFailureKind, "other">] | null {
  return kind === "other" ? null : DECIDE_FAILURE_KEYS[kind];
}

// ── BRA-320 / BRA-322: the home "Waiting for you" cards ──

export type HomeApprovalCard<T> = {
  approval: T;
  kind: ApprovalCardKind;
  /** The server says EXPIRED: a decision is certain to fail, so no flag matters. */
  serverExpired: boolean;
  /** Only the device clock says expiresAt has passed (the clock may be off; the server decides via 409). */
  clockExpired: boolean;
};

export type HomeExpiryFlags = { serverExpired: boolean; clockExpired: boolean; v2: boolean };

/** Server-reported expiry (status EXPIRED). Independent of DECISION_QUEUE_V2 and of the device clock. */
export function serverExpired(a: { status?: string | null; expiresAt?: string | null }): boolean {
  return a.status === "EXPIRED";
}

/** True when the card must not offer a decision: only the server says so. The device clock never closes one. */
export function homeCardExpired(f: HomeExpiryFlags): boolean {
  return f.serverExpired;
}

/** The note on the home card: server-expired says expired (flag-independent); a clock-only expiry warns, flag on only. */
export function homeExpiryKey(f: HomeExpiryFlags): "approvals.expired" | "approvals.expiredProbably" | null {
  if (f.serverExpired) return "approvals.expired";
  return f.v2 && f.clockExpired ? "approvals.expiredProbably" : null;
}

/**
 * Which pending approvals the home screen shows, in order. Live decide/answer cards first (server
 * order kept), then types this build cannot describe, then expired ones (they offer no decision, so
 * they never take a slot from a live card). At most `limit`. Only server-EXPIRED counts as expired: the
 * device clock does not close a decision, the server has the last word (409).
 */
export function homeApprovalCards<T extends { type?: string | null; status?: string | null; expiresAt?: string | null }>(
  approvals: readonly T[],
  now: number,
  limit = 3,
): HomeApprovalCard<T>[] {
  const rank = (c: HomeApprovalCard<T>) => (c.serverExpired ? 2 : c.kind === "open" ? 1 : 0);
  return approvals
    .map((approval) => {
      const server = serverExpired(approval);
      return {
        approval,
        kind: approvalCardKind(approval),
        serverExpired: server,
        clockExpired: !server && approvalExpiry(approval, now).kind === "clock-expired",
      };
    })
    .map((c, i) => ({ c, i }))
    .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
    .map(({ c }) => c)
    .slice(0, Math.max(0, limit));
}

/** What the home card draws: an expired approval can only be opened, never decided or answered. */
export function homeCardMode(kind: ApprovalCardKind, f: HomeExpiryFlags): ApprovalCardKind {
  return homeCardExpired(f) ? "open" : kind;
}

/** i18n key for a decide failure on the home card; null = use the generic `dashboard.decideFailed` text. Not flag-gated. */
export function homeDecideErrorKey(e: unknown): ReturnType<typeof decideFailureKey> {
  return decideFailureKey(decideFailureKind(e));
}

/** Accessibility label for a card button: the action plus which approval it acts on. */
export function approvalActionLabel(action: string, title: string | null | undefined): string {
  const name = (title ?? "").trim();
  return name ? `${action}: ${name}` : action;
}

// ── BRA-241 PR-3: the queue badge (flag on only) ──

/** The badge shows this many, then "99+". */
export const BADGE_MAX = 99;

const whole = (n: number) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

export type DecisionQueueBadge = { count: number; text: string | undefined };

/**
 * What is waiting for the user: approvals nobody has decided (server-EXPIRED already left out by the
 * caller, the same `skip` the approvals tab uses) plus the runs in the `stuck` bucket. `text` is
 * undefined when there is nothing to show.
 */
export function decisionQueueBadge(input: { waiting: number; stuck: number; waitingMore?: boolean; stuckMore?: boolean }): DecisionQueueBadge {
  const count = whole(input.waiting) + whole(input.stuck);
  if (count === 0) return { count, text: undefined };
  // Only the first page of each list is read: when a next page exists the number is a lower bound ("25+").
  if (count > BADGE_MAX) return { count, text: `${BADGE_MAX}+` };
  return { count, text: input.waitingMore || input.stuckMore ? `${count}+` : String(count) };
}

/** Accessibility label (i18n key + the number to say); null when there is no badge. */
export function decisionQueueBadgeLabel(badge: DecisionQueueBadge): { key: "approvals.badgeA11y"; n: string } | null {
  return badge.text === undefined ? null : { key: "approvals.badgeA11y", n: badge.text };
}

/**
 * Whether the badge may ask the server again. Flag off: never (no request, no change). Flag on: only
 * with a signed-in user and while the surface is open/focused; there is no background timer.
 */
export function shouldRefreshBadge(f: { v2: boolean; token: string | null | undefined; focused: boolean }): boolean {
  return f.v2 && !!f.token && f.focused;
}

// ── BRA-241 PR-4: what each choice will do (flag on only) ──

export type ApprovalOutcome = { approve: string; deny: string | null };
const GENERIC_OUTCOME: ApprovalOutcome = { approve: "approvals.outcome.generic.yes", deny: "approvals.outcome.generic.no" };

/**
 * i18n keys for the "If you approve: … / If you deny: …" lines, by approval type (same split as
 * `approvalCardKind`). An agent question has no Deny, so it only says what sending the answer does.
 * An unknown type or no type gets the generic text (the card itself only draws it where a decision is offered).
 */
export function approvalOutcome(a: { type?: string | null }): ApprovalOutcome {
  const kind = approvalCardKind(a);
  if (kind === "open") return GENERIC_OUTCOME;
  if (kind === "answer") return { approve: "approvals.outcome.answer.yes", deny: null };
  const pair = (name: string): ApprovalOutcome => ({ approve: `approvals.outcome.${name}.yes`, deny: `approvals.outcome.${name}.no` });
  switch (a.type) {
    case "SPEND": return pair("spend");
    case "EXTERNAL_CONTROL":
    case "SANDBOX_ESCAPE": return pair("access");
    case "HANDOFF": return pair("handoff");
    default: return pair("generic");
  }
}
