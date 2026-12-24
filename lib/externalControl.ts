/**
 * MOB-14: a person's own control of a connected automation, and its run history (server: OTO-03, EXTERNAL_PERSON_CONTROL).
 *
 * Rules that must hold:
 *  - Only what the server offers this person now gets a button. An older server offers nothing.
 *  - Nothing is sent before the person confirmed exactly this action. Most actions are first reviewed by the server; its
 *    answer must name the same action and target, and is sent back once.
 *  - One request per confirmation, never replayed after a token refresh and never repeated by itself.
 *  - "Nothing was sent" is said only when the server says so. Everything unclear is "it may have happened".
 */
import { useSyncExternalStore } from "react";
import { apiFetch, ApiError, OfflineBlockedError } from "./api";
import type { ExternalConnectionRow } from "./externalAutomation";
import type { ControlCopyKey } from "./externalControlCopy";

export type PersonAction = "TRIGGER" | "PAUSE" | "RESUME" | "RETRY" | "STOP";
export type Controls = Partial<Record<PersonAction, "direct" | "review">>;
export type RunStatus = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
export interface Flow { id: string; name: string; active: boolean | null }
export interface HistoryRow { id: string; externalId: string; workflowId: string | null; workflowName: string | null; status: RunStatus | null; startedAt: string | null; actions: ("RETRY" | "STOP")[] }

/** `name`: the automation or execution as the page shows it; `platform` and `label`: its connection when it was asked about. */
export interface Wanted { type: PersonAction; targetId: string; name: string; way: "direct" | "review"; platform: string; label: string }
export interface ServerReview { reviewId: string; platform: string; label: string; workflowName: string | null; startedAt: string | null; reasonRequired: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const time = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);
/** What the server takes as the target of a control. */
const TARGET = /^[a-zA-Z0-9_-]{1,128}$/;
const REVIEW_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const STATUSES: ReadonlySet<unknown> = new Set<RunStatus>(["PENDING", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"]);

/** A missing or unknown value is no permission. */
export function parseControls(raw: unknown): Controls {
  const controls: Controls = {};
  if (!isObj(raw)) return controls;
  for (const type of ["PAUSE", "RESUME", "RETRY", "STOP"] as const) if (raw[type] === "direct" || raw[type] === "review") controls[type] = raw[type];
  // The server takes no review of a trigger.
  if (raw.TRIGGER === "direct") controls.TRIGGER = "direct";
  return controls;
}

/** What can be done with one flow. When the platform does not say whether it is active, both ways are offered. */
export function flowActions(flow: Flow, controls: Controls): PersonAction[] {
  if (!TARGET.test(flow.id)) return [];
  return (["TRIGGER", "PAUSE", "RESUME"] as const).filter(type => controls[type] &&
    !(type === "PAUSE" && flow.active === false) && !(type === "RESUME" && flow.active === true));
}

export function parseFlows(raw: unknown): Flow[] {
  if (!Array.isArray(raw)) throw new Error("Unreadable automations");
  return raw.map((r): Flow => {
    if (!isObj(r) || !text(r.id)) throw new Error("Unreadable automation");
    return { id: r.id as string, name: text(r.name) ?? (r.id as string), active: typeof r.active === "boolean" ? r.active : null };
  });
}

export function parseHistory(raw: unknown): HistoryRow[] {
  if (!Array.isArray(raw)) throw new Error("Unreadable history");
  return raw.map((r): HistoryRow => {
    if (!isObj(r) || !text(r.id) || typeof r.externalId !== "string") throw new Error("Unreadable execution");
    const offered = Array.isArray(r.actions) && TARGET.test(r.externalId) ? r.actions : [];
    return {
      id: r.id as string, externalId: r.externalId, workflowId: text(r.workflowId), workflowName: text(r.workflowName),
      status: STATUSES.has(r.status) ? (r.status as RunStatus) : null, startedAt: time(r.startedAt),
      actions: (["RETRY", "STOP"] as const).filter(type => offered.includes(type)),
    };
  });
}

const route = (connectionId: string) => `/external-connections/${encodeURIComponent(connectionId)}`;
/** The list is asked live from the platform. */
export const fetchFlows = async (token: string, id: string) => parseFlows(await apiFetch<unknown>(`${route(id)}/workflows`, { token, timeoutMs: 30_000 }));
export const fetchHistory = async (token: string, id: string) => parseHistory(await apiFetch<unknown>(`${route(id)}/runs`, { token, timeoutMs: 15_000 }));

/** An end of something is let through while new AI requests are blocked; what starts work again is not. */
const ends = (type: PersonAction) => type === "PAUSE" || type === "STOP";
const post = (token: string, path: string, type: PersonAction, body: object, timeoutMs: number, replay: boolean) => apiFetch<unknown>(path, {
  method: "POST", token, timeoutMs, body: JSON.stringify(body), forceCloud: ends(type), canReplayAfterRefresh: () => replay,
});

/** First request: the server says what would happen. Nothing reaches the platform, so it may be asked again after a token refresh. */
export async function askReview(token: string, conn: ExternalConnectionRow, { type, targetId }: Wanted): Promise<ServerReview> {
  const raw = await post(token, `${route(conn.id)}/control/review`, type, { type, targetId }, 15_000, true);
  if (!isObj(raw) || typeof raw.reviewId !== "string" || !REVIEW_ID.test(raw.reviewId) || raw.type !== type || raw.targetId !== targetId ||
      !text(raw.platform) || typeof raw.label !== "string" || typeof raw.reasonRequired !== "boolean") throw new ApiError(502, "Unreadable review");
  const execution = isObj(raw.execution) ? raw.execution : {};
  return { reviewId: raw.reviewId, platform: raw.platform as string, label: raw.label,
    workflowName: text(execution.workflowName), startedAt: time(execution.startedAt), reasonRequired: raw.reasonRequired };
}

/** Second request, or the only one of a "direct" action. The server may need 24 seconds. */
export function sendControl(token: string, connectionId: string, { type, targetId }: Wanted, review: ServerReview | null, reason: string): Promise<unknown> {
  return post(token, `${route(connectionId)}/control`, type, {
    type, targetId, ...(review ? { reviewId: review.reviewId } : {}), ...(review?.reasonRequired ? { reason } : {}),
  }, 45_000, false);
}

export type ControlResult = Extract<ControlCopyKey, "accepted" | "notSent" | "notAccepted" | "signedOut" | `control${string}`> | "blocked";

/** What an error of the second request says. `sent` is false for the review: nothing can have happened there. */
export function controlResult(error: unknown, sent = true): ControlResult {
  if (error instanceof OfflineBlockedError) return "blocked";
  const { status, code } = (error && typeof error === "object" ? error : {}) as { status?: unknown; code?: unknown };
  if (code === "CONTROL_OUTCOME_UNKNOWN") return "controlUnknown";
  if (code === "CONTROL_ALREADY_SENT") return "controlAlready";
  if (code === "CONTROL_EXPIRED") return "controlExpired";
  if (code === "CONTROL_NOT_REACHED") return "controlNotReached";
  if (status === 409) return "controlChanged";
  if (code === "CONTROL_REFUSED") return "controlRefused";
  if (typeof status === "number" && status >= 400 && status < 500 && status !== 408) {
    return status === 429 ? "notSent" : status === 401 ? "signedOut" : "notAccepted";
  }
  // An answer without a code can come from the way there or from an older server, after the request went on.
  return sent ? "controlUnknown" : "notSent";
}

export const acceptedAnswer = (raw: unknown): ControlResult => (isObj(raw) && raw.ok === true ? "accepted" : "controlUnknown");

/**
 * Kept outside the screen, one entry per sign-in and connection: whoever leaves while a request is on its way must not
 * come back to a page that knows nothing of it. Memory only.
 */
export type ControlPhase =
  | { k: "idle" }
  | { k: "asking"; wanted: Wanted }
  | { k: "confirm"; wanted: Wanted; review: ServerReview | null; unverified?: boolean }
  /** Face ID is asked: nothing is on its way yet, and it can still be withdrawn. */
  | { k: "verifying"; wanted: Wanted; review: ServerReview | null }
  | { k: "sending"; wanted: Wanted; review: ServerReview | null }
  | { k: "done"; wanted: Wanted; result: ControlResult };

const IDLE: ControlPhase = { k: "idle" };
const phases = new Map<string, ControlPhase>();
const listeners = new Set<() => void>();
const watch = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const controlKey = (generation: number, connectionId: string) => `${generation}:${connectionId}`;
export const readControl = (key: string): ControlPhase => phases.get(key) ?? IDLE;
export function writeControl(key: string, phase: ControlPhase): void {
  if (phase.k === "idle") phases.delete(key); else phases.set(key, phase);
  listeners.forEach(cb => cb());
}
export function useControl(key: string): ControlPhase {
  const read = () => readControl(key);
  return useSyncExternalStore(watch, read, read);
}
/** The person left the page: a question is withdrawn; a request on its way and an answer that sends the person to the platform stay. */
export function leaveControl(key: string): void {
  const phase = readControl(key);
  if (phase.k === "sending" || (phase.k === "done" && (phase.result === "controlUnknown" || phase.result === "controlAlready")) || phase.k === "idle") return;
  writeControl(key, IDLE);
}
