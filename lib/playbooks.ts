/**
 * EK1-08 (BRA-445): playbooks of the server. A playbook is a job saved from one approved run; every start stays within
 * that run's limits. The server decides what may be saved and started; the phone only asks and shows its answer.
 * Pure logic. See docs/playbooks.md.
 */
import { plainNumber, smallCurrency } from "./format";

export interface PlaybookCap { maxUsd?: number; maxTokens?: number; maxSteps?: number; timeoutMs?: number; maxRetries?: number }
export interface Playbook { id: string; name: string; stepCount: number; imported: boolean; cap: PlaybookCap | null; refusal: string | null }
export interface PlaybookPage { items: Playbook[]; nextCursor: string | null }

const CAP_KEYS = ["maxUsd", "maxTokens", "maxSteps", "timeoutMs", "maxRetries"] as const;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (): never => { throw new Error("Invalid playbook answer"); };

function parseCap(v: unknown): PlaybookCap | null {
  if (v === null) return null;
  if (!isObject(v)) return bad();
  const cap: PlaybookCap = {};
  for (const k of CAP_KEYS) {
    const n = v[k];
    if (n === undefined) continue;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return bad();
    cap[k] = n;
  }
  return cap;
}

/** Throws on anything the server contract does not allow: a limit is never shown from a guess. */
export function parsePlaybookPage(v: unknown): PlaybookPage {
  if (!isObject(v) || !Array.isArray(v.items) || !(v.nextCursor === null || typeof v.nextCursor === "string")) return bad();
  const items = v.items.map((p): Playbook => {
    if (!isObject(p) || typeof p.id !== "string" || !p.id || typeof p.name !== "string" || typeof p.imported !== "boolean"
      || typeof p.stepCount !== "number" || !Number.isInteger(p.stepCount) || p.stepCount < 0
      || !(p.refusal === null || typeof p.refusal === "string")) return bad();
    return { id: p.id, name: p.name, stepCount: p.stepCount, imported: p.imported, cap: parseCap(p.cap), refusal: p.refusal };
  });
  return { items, nextCursor: v.nextCursor };
}

const BLOCKED: Record<string, string> = {
  playbook_definition_changed: "steps", playbook_agents_changed: "agents",
  playbook_settings_changed: "settings", playbook_permissions_changed: "permissions",
};
/** Why it cannot be started. A reason this version does not know reads as damaged: it cannot start either way. */
export const blockedKey = (code: string) => `playbook.blocked.${Object.hasOwn(BLOCKED, code) ? BLOCKED[code] : "damaged"}`;

const PREFIX = "playbook_capture_";
const NOT_SAVED: Record<string, string> = {
  not_completed: "unfinished", step_failed: "unfinished", not_by_person: "person", approval_open: "approval",
  delivery_not_approved: "delivery", over_limits: "limits", budget_invalid: "limits",
  job_changed: "changed", agents_changed: "changed", settings_changed: "changed", permissions_changed: "changed",
  is_playbook: "replay", archived: "archived", not_owner: "owner",
};
/** The answer to a save that failed. `done` = nothing is left to do for this run. */
export function saveRefusal(status: number, code: string | undefined): { key: string; done: boolean } {
  // No answer, or one that says nothing about the save. A repeat is safe: a run is saved once.
  if (status < 400 || status >= 500) return { key: "playbook.notSaved.unknown", done: false };
  const short = code?.startsWith(PREFIX) ? code.slice(PREFIX.length) : "";
  if (short === "already_saved") return { key: "playbook.savedAlready", done: true };
  return { key: `playbook.notSaved.${Object.hasOwn(NOT_SAVED, short) ? NOT_SAVED[short] : "failed"}`, done: false };
}

/** The limits of a playbook as [text key, value]. */
export function capLines(cap: PlaybookCap | null): [string, string][] {
  if (!cap) return [];
  const lines: [string, number | undefined, (n: number) => string][] = [
    ["usd", cap.maxUsd, smallCurrency], ["steps", cap.maxSteps, plainNumber], ["tokens", cap.maxTokens, plainNumber],
    ["time", cap.timeoutMs, n => plainNumber(n / 60_000)], ["retries", cap.maxRetries, plainNumber],
  ];
  return lines.flatMap(([k, n, show]): [string, string][] => (n === undefined ? [] : [[`playbook.cap.${k}`, show(n)]]));
}
