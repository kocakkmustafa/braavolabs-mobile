import { parseUsdInput } from "./limitDecision";

/**
 * SOH-09 d: the phone side of the scheduled digest (server: PATCH /pipelines/:id/digest,
 * platform digest-router.ts; state is `config.digest` of GET /pipelines/:id).
 *
 * Pure core, no React. Rules:
 *  - The state shown after a save is always READ BACK from the server, never the typed value.
 *  - "saved" needs a clear 200 in the documented shape AND a read-back that equals what was asked.
 *    Anything else (lost answer, 5xx, odd body, failed or different read-back) is "unsure".
 *  - A 404 that is not "Pipeline not found" means the server has no such route: the control is hidden.
 *    The card asks first (askDigestRoute) and offers the control only after a definite yes.
 *  - Odd stored data never throws: a config that is not an object is "off" (as the server reads it),
 *    a malformed marker is "unreadable", a missing config is "unknown" (nothing is shown).
 */

export const DIGEST_MAX_USD = 1_000_000;

export type DigestState =
  | { kind: "unknown" }
  | { kind: "unreadable" }
  | { kind: "off" }
  | { kind: "on"; maxCostUsd: number | null };

export type DigestAsk = { enabled: boolean; maxCostUsd: number | null };

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const cents = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const validCeiling = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= DIGEST_MAX_USD && cents(n);

/** The digest state of a GET /pipelines/:id answer, read like the server's parseDigestConfig. */
export function readDigestState(pipeline: { config?: unknown } | null | undefined): DigestState {
  if (!pipeline || !("config" in pipeline) || pipeline.config === undefined) return { kind: "unknown" };
  const config = pipeline.config;
  if (!record(config) || !Object.prototype.hasOwnProperty.call(config, "digest")) return { kind: "off" };
  const raw = config.digest;
  if (raw === undefined || raw === null || raw === false) return { kind: "off" };
  if (raw === true) return { kind: "on", maxCostUsd: null };
  if (!record(raw)) return { kind: "unreadable" };
  if (Object.keys(raw).some((k) => k !== "maxCostUsd")) return { kind: "unreadable" };
  const ceiling = raw.maxCostUsd;
  if (ceiling === undefined || ceiling === null) return { kind: "on", maxCostUsd: null };
  const n = typeof ceiling === "string" && ceiling.trim() !== "" ? Number(ceiling) : ceiling;
  return validCeiling(n) ? { kind: "on", maxCostUsd: n } : { kind: "unreadable" };
}

/** Owner and admin may change it (server: billing:budget). The server still decides. */
export function canEditDigest(role: unknown): boolean {
  return typeof role === "string" && (role.toUpperCase() === "OWNER" || role.toUpperCase() === "ADMIN");
}

/** Empty = no limit (null). A number from 0 to 1,000,000 with at most two decimals. Anything else = "invalid". */
export function parseCeilingInput(text: string): number | null | "invalid" {
  if (text.trim() === "") return null;
  const n = parseUsdInput(text);
  return n !== null && validCeiling(n) ? n : "invalid";
}

export type DigestNoticeKey =
  | "digest.err.tooFrequent" | "digest.err.ceiling" | "digest.err.managerLock" | "digest.err.forbidden"
  | "digest.err.notScheduled" | "digest.err.playbook" | "digest.err.busy" | "digest.err.notFound"
  | "digest.err.generic";

export type Refusal = { kind: "refused"; key: DigestNoticeKey } | { kind: "noRoute" } | { kind: "unclear" };

/**
 * Classify a failed PATCH. Only the schedule refusal carries a server code
 * (digest_schedule_too_frequent); the others are told apart by status and the
 * stable start of the server's message, and anything unrecognised is the generic refusal.
 */
export function classifyDigestError(err: unknown): Refusal {
  // Duck-typed on ApiError (status, message, code) so this file stays free of the react-native import chain.
  if (!record(err) && !(err instanceof Error)) return { kind: "unclear" };
  const e = err as { status?: unknown; code?: unknown; message?: unknown };
  if (typeof e.status !== "number") return { kind: "unclear" };
  const { status } = e;
  const code = typeof e.code === "string" ? e.code : undefined;
  const message = typeof e.message === "string" ? e.message : "";
  if (status === 403) return { kind: "refused", key: "digest.err.forbidden" };
  if (status === 404) return /^pipeline not found$/i.test(message.trim()) ? { kind: "refused", key: "digest.err.notFound" } : { kind: "noRoute" };
  if (status === 400) {
    if (code === "digest_schedule_too_frequent") return { kind: "refused", key: "digest.err.tooFrequent" };
    if (/^maxCostUsd/.test(message) || message === "Validation error") return { kind: "refused", key: "digest.err.ceiling" };
    return { kind: "refused", key: "digest.err.generic" };
  }
  if (status === 409) {
    if (/manager agent/i.test(message)) return { kind: "refused", key: "digest.err.managerLock" };
    if (/send maxCostUsd/i.test(message)) return { kind: "refused", key: "digest.err.ceiling" };
    if (/only a scheduled pipeline/i.test(message)) return { kind: "refused", key: "digest.err.notScheduled" };
    if (/playbook/i.test(message)) return { kind: "refused", key: "digest.err.playbook" };
    if (/changed at the same time|too many pipelines|schedule changed/i.test(message)) return { kind: "refused", key: "digest.err.busy" };
    return { kind: "refused", key: "digest.err.generic" };
  }
  // 0 (no answer), 5xx, 408/429 and the like: the write may or may not have landed.
  if (status === 0 || status >= 500 || status === 408 || status === 429) return { kind: "unclear" };
  return { kind: "refused", key: "digest.err.generic" };
}

export type SaveResult =
  | { kind: "saved"; state: DigestState }
  | { kind: "refused"; key: DigestNoticeKey; state: DigestState | null }
  | { kind: "noRoute" }
  /** Answer unclear, or the read-back is missing or differs: `state` is what the server shows (null = could not read). */
  | { kind: "unsure"; reason: "unclear" | "answer" | "readback" | "differs"; state: DigestState | null };

export interface DigestPort {
  patch(ask: DigestAsk): Promise<unknown>;
  read(): Promise<{ config?: unknown } | null | undefined>;
}

/** The documented 200 answer: { id, digest: { enabled, maxCostUsd } } matching the request. */
function answerMatches(answer: unknown, pipelineId: string, ask: DigestAsk): boolean {
  if (!record(answer) || answer.id !== pipelineId || !record(answer.digest)) return false;
  const { enabled, maxCostUsd } = answer.digest;
  const expected = ask.enabled ? ask.maxCostUsd : null;
  return enabled === ask.enabled && (maxCostUsd ?? null) === expected;
}

function stateMatches(state: DigestState, ask: DigestAsk): boolean {
  if (!ask.enabled) return state.kind === "off";
  return state.kind === "on" && state.maxCostUsd === ask.maxCostUsd;
}

async function readBack(port: DigestPort): Promise<DigestState | null> {
  try {
    const state = readDigestState(await port.read());
    return state.kind === "unknown" ? null : state;
  } catch { return null; }
}

/** Send, then read back from the server and decide from that read. Never throws. */
export async function saveDigest(port: DigestPort, pipelineId: string, ask: DigestAsk): Promise<SaveResult> {
  let answer: unknown;
  try {
    answer = await port.patch(ask);
  } catch (err) {
    const c = classifyDigestError(err);
    if (c.kind === "noRoute") return { kind: "noRoute" };
    const state = await readBack(port);
    if (c.kind === "refused") return { kind: "refused", key: c.key, state };
    // A lost answer may still have landed: never "saved" from here, even if the read-back agrees.
    return { kind: "unsure", reason: "unclear", state };
  }
  const state = await readBack(port);
  if (!answerMatches(answer, pipelineId, ask)) return { kind: "unsure", reason: "answer", state };
  if (state === null) return { kind: "unsure", reason: "readback", state: null };
  return stateMatches(state, ask) ? { kind: "saved", state } : { kind: "unsure", reason: "differs", state };
}

/**
 * Does the server have the digest route? The probe is the setter with an empty body: a server with
 * the route refuses it before it reads or writes anything, a server without it answers a plain 404.
 * Only that 404 says no, and only a refusal by the route itself says yes. Everything else (no answer, 5xx,
 * 429, a 401 or 403 from in front of the route, a success the route never gives) is unknown: ask again later.
 */
export async function askDigestRoute(probe: () => Promise<unknown>): Promise<"yes" | "no" | "unknown"> {
  try { await probe(); return "unknown"; } catch (err) {
    const answer = classifyDigestError(err);
    if (answer.kind === "noRoute") return "no";
    // Only words the route itself uses count: a bare 400 or 403 may come from something in front of it.
    return answer.kind === "refused" && answer.key !== "digest.err.generic" && answer.key !== "digest.err.forbidden" ? "yes" : "unknown";
  }
}

/**
 * A read that started at or before the end of the last save may predate it; only later reads are trusted.
 * Both times come from performance.now(): the wall clock can be set back while the screen is open.
 */
export function isStaleRead(readStartedAt: number, lastSaveEnd: number): boolean {
  return !(readStartedAt > lastSaveEnd);
}
