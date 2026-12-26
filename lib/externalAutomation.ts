/**
 * MOB-14: phone side of external automation alerts (OTO-01 health) and the
 * approvals the server pins to one review: RETRY / STOP (OTO-03) and PAUSE /
 * RESUME of n8n and Make (ENT-10). Pure rules plus two thin network calls.
 *
 * Rules that must hold:
 *  - Flag OFF (the default) changes nothing: no health read, no new card.
 *  - Health is only what the server's verdict says. A malformed, foreign or
 *    stale read is UNKNOWN, never OK. A poll is not a success (server rule).
 *  - A pinned control is decided on the existing `POST /approvals/:id/decide` with the
 *    server's own `controlReview` echoed back unchanged (it must match the card
 *    row), and a written reason for STOP. Reject sends no review.
 *  - One POST per human tap, never replayed after a token refresh. If the
 *    outcome of that POST is not known (network, timeout, 5xx, bad body) it is
 *    UNCERTAIN: we read the approval once, and never send the decision again by
 *    ourselves. Even a recorded APPROVED does not prove the provider executed.
 */
import { decideFailureKind, refusalKey } from "./decisionQueue";
import { stillOpen } from "./approvalOpen";
import { api, apiFetch } from "./api";
import { parseControls, type Controls } from "./externalControl";

/** Build flag, OFF. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on. */
export function externalAutomationEnabled(): boolean {
  return process.env.EXPO_PUBLIC_EXTERNAL_AUTOMATION === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
}

const ID = /^[a-zA-Z0-9_-]{1,128}$/;
const REVISION = /^[a-f0-9]{64}$/;
export const REASON_MAX = 4000;
export const HEALTH_MAX_AGE_MS = 10 * 60 * 1000;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export type ControlAction = "PAUSE" | "RESUME" | "RETRY" | "STOP";
const ACTIONS: ReadonlySet<unknown> = new Set<ControlAction>(["PAUSE", "RESUME", "RETRY", "STOP"]);
export interface ControlReview {
  approvalId: string; runId: string; userId: string; connectionId: string; targetId: string;
  action: ControlAction; revision: string;
}
export interface ExternalControlView {
  approvalId: string; connectionId: string; targetId: string; action: ControlAction;
  needsReason: boolean; review: ControlReview;
}

const KEYS = ["action", "approvalId", "connectionId", "revision", "runId", "targetId", "userId"];

/** The server's review, accepted only if it is exactly what the card row says. */
export function parseControlReview(raw: unknown, row: { id: string; runId: string }): ControlReview | null {
  if (!isObj(raw) || Object.keys(raw).sort().join() !== KEYS.join()) return null;
  const r = raw as Record<string, unknown>;
  if (!ACTIONS.has(r.action)) return null;
  for (const k of ["approvalId", "runId", "userId", "connectionId", "targetId"]) {
    if (typeof r[k] !== "string" || !ID.test(r[k] as string)) return null;
  }
  if (typeof r.revision !== "string" || !REVISION.test(r.revision)) return null;
  if (r.approvalId !== row.id || r.runId !== row.runId) return null;
  return r as unknown as ControlReview;
}

/** null = this card keeps the generic path (flag off, other type, not pending, or no valid review). */
export function externalControlView(
  approval: { id: string; runId: string; type?: string; status?: string; controlReview?: unknown },
  enabled: boolean = externalAutomationEnabled(),
): ExternalControlView | null {
  if (!enabled || approval.type !== "EXTERNAL_CONTROL" || approval.status !== "PENDING") return null;
  const review = parseControlReview(approval.controlReview, approval);
  if (!review) return null;
  return { approvalId: review.approvalId, connectionId: review.connectionId, targetId: review.targetId,
    action: review.action, needsReason: review.action === "STOP", review };
}

export type ReasonCheck = { ok: true; reason: string } | { ok: false; why: "empty" | "too_long" };
export function checkReason(text: string): ReasonCheck {
  const reason = text.trim();
  if (!reason) return { ok: false, why: "empty" };
  return reason.length > REASON_MAX ? { ok: false, why: "too_long" } : { ok: true, reason };
}

export type DecisionBody = { decision: "APPROVED" | "REJECTED"; controlReview?: ControlReview; reason?: string; window?: string };
/** null = refused locally (STOP approve without a usable reason). */
export function buildDecisionBody(view: ExternalControlView, decision: "APPROVED" | "REJECTED", reasonText: string): DecisionBody | null {
  const checked = checkReason(reasonText);
  if (decision === "REJECTED") return { decision, ...(checked.ok ? { reason: checked.reason } : {}) };
  if (view.needsReason && !checked.ok) return null;
  return { decision, controlReview: view.review, ...(checked.ok ? { reason: checked.reason } : {}) };
}

export type DecisionOutcome =
  | { state: "recorded"; decision: "APPROVED" | "REJECTED" }
  | { state: "refused"; status: number; seat?: true }
  /** `conflict`: the server answered 409; when the approval still waits, this decision was refused, not lost. */
  | { state: "uncertain"; conflict?: "expired" | "other" };

const status = (e: unknown): number | null =>
  e && typeof e === "object" && "status" in e && Number.isInteger((e as { status: unknown }).status) ? (e as { status: number }).status : null;

/** Exactly one `post`. 4xx (except 401/408/409/429) is a definite no; everything else unknown is UNCERTAIN. */
export async function sendDecision(post: () => Promise<unknown>, expected: "APPROVED" | "REJECTED"): Promise<DecisionOutcome> {
  try {
    const res = await post();
    return isObj(res) && res.success === true && res.decision === expected
      ? { state: "recorded", decision: expected } : { state: "uncertain" };
  } catch (e) {
    if (stillOpen(e)) throw e; // OTO-02: nothing was sent, the card stays
    const s = status(e);
    // 401/409: the state may have changed under us (another admin, expired session): re-read, never claim "not run".
    if (s !== null && s >= 400 && s < 500 && s !== 401 && s !== 408 && s !== 409 && s !== 429) return { state: "refused", status: s, ...(refusalKey(e) === "approvals.err.seat" ? { seat: true as const } : {}) };
    return s === 409 ? { state: "uncertain", conflict: decideFailureKind(e) === "expired" ? "expired" : "other" } : { state: "uncertain" };
  }
}

export type Resolved = { state: "recorded"; decision: "APPROVED" | "REJECTED" } | { state: "expired" } | { state: "not_recorded" } | { state: "uncertain" };
/** One read of the approval after an uncertain send. Never re-sends. PENDING means the human may decide again, deliberately. */
export async function resolveUncertain(read: () => Promise<string | null>): Promise<Resolved> {
  let st: string | null;
  try { st = await read(); } catch { return { state: "uncertain" }; }
  if (st === "APPROVED" || st === "REJECTED") return { state: "recorded", decision: st };
  if (st === "EXPIRED") return { state: "expired" };
  if (st === "PENDING") return { state: "not_recorded" };
  return { state: "uncertain" };
}

// ── health ──────────────────────────────────────────────────────────────
export type HealthVerdict = "OK" | "LATE" | "NO_SUCCESS" | "UNKNOWN";
export interface HealthView {
  verdict: HealthVerdict;
  lastSuccessAt: string | null;
  /** "started" = only the start time is known (lower bound). */
  basis: "finished" | "started" | null;
  lateBySec: number;
  pollError: boolean;
  costReportedRuns: number | null;
  costUnknownRuns: number | null;
}
export const UNKNOWN_HEALTH: HealthView = { verdict: "UNKNOWN", lastSuccessAt: null, basis: null, lateBySec: 0, pollError: false, costReportedRuns: null, costUnknownRuns: null };

const nonNegInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const iso = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));

export function parseHealth(raw: unknown, connectionId: string, now: number): HealthView {
  if (!isObj(raw) || raw.connectionId !== connectionId || !iso(raw.checkedAt)) return UNKNOWN_HEALTH;
  const checked = Date.parse(raw.checkedAt);
  if (checked > now + HEALTH_MAX_AGE_MS || now - checked > HEALTH_MAX_AGE_MS) return UNKNOWN_HEALTH;
  const v = raw.verdict;
  if (v !== "OK" && v !== "LATE" && v !== "NO_SUCCESS") return UNKNOWN_HEALTH;
  const ls = raw.lastSuccess;
  let lastSuccessAt: string | null = null;
  let basis: HealthView["basis"] = null;
  if (v === "NO_SUCCESS") {
    if (ls !== null) return UNKNOWN_HEALTH;
  } else {
    if (!isObj(ls) || !iso(ls.at) || (ls.basis !== "finished" && ls.basis !== "started")) return UNKNOWN_HEALTH;
    lastSuccessAt = ls.at; basis = ls.basis;
  }
  if (!nonNegInt(raw.lateBySec) || (v !== "LATE" && raw.lateBySec !== 0)) return UNKNOWN_HEALTH;
  const q = isObj(raw.query) ? raw.query : null;
  const c = isObj(raw.cost) ? raw.cost : null;
  return {
    verdict: v, lastSuccessAt, basis, lateBySec: raw.lateBySec,
    // Poll facts are never success evidence; a missing or errored poll is shown as a warning only.
    pollError: !q || (typeof q.error === "string" && q.error !== "") || (q.error !== null && q.error !== undefined && typeof q.error !== "string"),
    costReportedRuns: c && nonNegInt(c.reportedRuns) ? c.reportedRuns : null,
    costUnknownRuns: c && nonNegInt(c.unknownRuns) ? c.unknownRuns : null,
  };
}

/** Read-only. Any failure (incl. 404 while the server flag is off) is UNKNOWN, not OK. */
export async function fetchHealth(token: string, connectionId: string, now: () => number = Date.now): Promise<HealthView> {
  if (!ID.test(connectionId)) return UNKNOWN_HEALTH;
  try {
    const raw = await apiFetch<unknown>(`/external-connections/${encodeURIComponent(connectionId)}/health`, { token, timeoutMs: 8000 });
    return parseHealth(raw, connectionId, now());
  } catch { return UNKNOWN_HEALTH; }
}

export interface ExternalConnectionRow {
  id: string; label: string; platform: string; enabled: boolean;
  /** What this person can do here now; an older server says nothing, then there is nothing. */
  controls: Controls; lastPolledAt: string | null;
  /** The last read failed: its time says nothing about how old the history is. */
  pollFailed: boolean;
}

/** The connections this person may see. A row that cannot be read is refused with the whole list: never a shorter one. */
export async function fetchConnections(token: string): Promise<ExternalConnectionRow[]> {
  const raw = await apiFetch<unknown>("/external-connections", { token, timeoutMs: 8000 });
  if (!Array.isArray(raw)) throw new Error("Unreadable connections");
  const rows = raw.map((r): ExternalConnectionRow => {
    if (!isObj(r) || typeof r.id !== "string" || !ID.test(r.id) || typeof r.label !== "string" ||
        typeof r.platform !== "string" || typeof r.enabled !== "boolean") throw new Error("Unreadable connection");
    return { id: r.id, label: r.label, platform: r.platform, enabled: r.enabled,
      controls: parseControls(r.controls), lastPolledAt: iso(r.lastPolledAt) ? r.lastPolledAt : null, pollFailed: r.status === "ERROR" };
  });
  if (new Set(rows.map(r => r.id)).size !== rows.length) throw new Error("Repeated connection");
  return rows;
}

/** Health of each connection that is switched on, a few at a time. What cannot be read is UNKNOWN. */
export async function fetchHealths(token: string, rows: readonly ExternalConnectionRow[], now: () => number = Date.now): Promise<Map<string, HealthView>> {
  const waiting = rows.filter(r => r.enabled);
  const found = new Map<string, HealthView>();
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) found.set(next.id, await fetchHealth(token, next.id, now));
  }));
  return found;
}

/** The single POST. Never replayed after a refresh (item: never re-execute on uncertainty). */
export function postExternalDecision(token: string, approvalId: string, body: DecisionBody): Promise<unknown> {
  return apiFetch<unknown>(`/approvals/${encodeURIComponent(approvalId)}/decide`, {
    method: "POST", body: JSON.stringify(body), token, canReplayAfterRefresh: () => false,
  });
}

/** Where the approval is now, by reading the lists once each. null = not found anywhere (unknown). */
export async function readApprovalStatus(token: string, id: string): Promise<string | null> {
  for (const st of ["PENDING", "APPROVED", "EXPIRED", "REJECTED"] as const) {
    const page = await api.listApprovalsPage(token, st, null, 100);
    if (page.approvals.some(a => a.id === id)) return st;
  }
  return null;
}
