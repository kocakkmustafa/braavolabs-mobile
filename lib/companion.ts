/**
 * Relay companion — pure logic for the mobile "Companion" surface (Companion
 * channel, Slice 3): watch / steer / approve a LOCAL desktop or CLI session
 * from the phone, over the cloud relay control-plane.
 *
 * WHY PURE (no react-native / expo imports): mirrors lib/offlineRouting.ts —
 * unit-tested in plain node-env Vitest with zero native shims. This module
 * holds everything that can be verified without React Native: the wire
 * shapes, the base64 codec for terminal output chunks, the poll bookkeeping
 * (next `after` cursor, when to stop, how to merge pages of events without
 * duplicates), and the event -> short-text mapping. app/companion/[id].tsx
 * and app/companion/index.tsx import these instead of re-implementing them
 * inline; lib/api.ts imports the wire types + base64Encode (for its mock
 * fixtures).
 */

// ─── Wire types (mirror the relay control-plane contract) ──────────────────

export type RelaySessionSurface = "desktop" | "cli";
export type RelaySessionStatus = "active" | "ended";
export type RelayAgentStatus = "running" | "idle" | "ended";

export interface RelaySession {
  sessionId: string;
  surface: RelaySessionSurface;
  label?: string;
  cwd?: string;
  status: RelaySessionStatus;
  createdAt: string;
}

interface SessionEventBase {
  sessionId: string;
  seq: number;
  ts: string;
}

export interface ApprovalRequestEvent extends SessionEventBase {
  type: "approval-request";
  actionId: string;
  kind: string;
  dialogText: string;
}
export interface AgentTurnEvent extends SessionEventBase {
  type: "agent-turn";
  summary: string;
}
export interface OutputEvent extends SessionEventBase {
  type: "output";
  /** Base64-encoded terminal output chunk — decode with base64Decode(). */
  textB64: string;
}
export interface AuditEvent extends SessionEventBase {
  type: "audit";
  summary: string;
}
export interface StatusEvent extends SessionEventBase {
  type: "status";
  state: RelayAgentStatus;
}

/** Discriminated union of every event the poll endpoint can return. */
export type SessionEvent =
  | ApprovalRequestEvent
  | AgentTurnEvent
  | OutputEvent
  | AuditEvent
  | StatusEvent;

export interface RelayEventsPoll {
  events: SessionEvent[];
  lastSeq: number;
  ended: boolean;
}

export type ControlCommand =
  | { type: "steer"; message: string }
  | { type: "approve"; actionId: string }
  | { type: "reject"; actionId: string }
  | { type: "kill" };

// ─── Command builders — one seam so every caller sends the exact wire shape ──

export function steerCommand(message: string): ControlCommand {
  return { type: "steer", message };
}
export function approveCommand(actionId: string): ControlCommand {
  return { type: "approve", actionId };
}
export function rejectCommand(actionId: string): ControlCommand {
  return { type: "reject", actionId };
}
export function killCommand(): ControlCommand {
  return { type: "kill" };
}

// ─── Poll bookkeeping ────────────────────────────────────────────────────────

/**
 * The next `after` cursor to poll with, given the previous cursor and a poll
 * result. Always monotonic — never regresses even if a page ever came back
 * with a `lastSeq` that (erroneously) didn't advance.
 */
export function nextPollAfter(
  current: number,
  poll: Pick<RelayEventsPoll, "lastSeq">,
): number {
  // Defence in depth: a malformed backend lastSeq (NaN/undefined/Infinity)
  // would otherwise poison the monotonic cursor via Math.max → the poll would
  // stop advancing. Ignore a non-finite lastSeq and keep the current cursor.
  const last = Number.isFinite(poll.lastSeq) ? poll.lastSeq : current;
  return Math.max(current, last);
}

/**
 * Poll-while-live stop condition. The server's top-level `ended` flag is the
 * single source of truth for "this session is over" — NOT inferred from a
 * `status` event in the page, which may not be the last event ever emitted.
 */
export function shouldStopPolling(poll: Pick<RelayEventsPoll, "ended">): boolean {
  return poll.ended;
}

/**
 * Append a poll's events to the running list, de-duplicated by `seq` and
 * kept sorted ascending. Defensive: `after=lastSeq` polling should never
 * overlap, but a retried poll (e.g. after a transient network error) could
 * resend a page already rendered — dropping already-seen seqs keeps the
 * render list append-only and duplicate-free.
 */
export function mergeSessionEvents(
  prev: SessionEvent[],
  incoming: SessionEvent[],
): SessionEvent[] {
  if (incoming.length === 0) return prev;
  const seen = new Set(prev.map((e) => e.seq));
  const fresh = incoming.filter((e) => {
    if (seen.has(e.seq)) return false;
    seen.add(e.seq);
    return true;
  });
  if (fresh.length === 0) return prev;
  return [...prev, ...fresh].sort((a, b) => a.seq - b.seq).slice(-500);
}

/**
 * Short plain-text summary of an event — used for the accessibility label on
 * each event row, and lets tests assert the event -> text mapping without
 * rendering React Native.
 */
export function summarizeEvent(event: SessionEvent): string {
  switch (event.type) {
    case "approval-request":
      return event.dialogText;
    case "agent-turn":
      return event.summary;
    case "audit":
      return event.summary;
    case "status":
      return event.state;
    case "output":
      return base64Decode(event.textB64);
  }
}

/** Pill tone for a relay session/live status — kept out of the shared
 *  StatusPill/StatusDot maps (which don't know "idle") so this stays a
 *  purely additive helper local to Companion screens. */
export function relayStatusTone(
  status: RelaySessionStatus | RelayAgentStatus,
): "cyan" | "muted" | "red" {
  if (status === "running") return "cyan";
  if (status === "ended") return "muted";
  return "muted"; // idle
}

// ─── Base64 codec (UTF-8 safe, dependency-free) ─────────────────────────────
//
// RN/Hermes ships neither a guaranteed global atob/btoa nor Buffer, and this
// module must stay import-free (no react-native, no expo) so it is testable
// in plain node Vitest — same constraint as lib/offlineRouting.ts. `textB64`
// (terminal output chunks) needs a decoder either way, so this is a small
// manual UTF-8 <-> base64 codec instead of reaching for a platform global or
// a new dependency for one field. base64Encode is also used by lib/api.ts's
// MOCK_MODE fixtures to construct textB64 without a real backend.

const BASE64_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function utf8Encode(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    const code = str.codePointAt(i) ?? 0;
    if (code > 0xffff) i++; // consumed the low surrogate too
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

function utf8Decode(bytes: number[]): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i] ?? 0;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0) {
      const b1 = bytes[i + 1] ?? 0;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0) {
      const b1 = bytes[i + 1] ?? 0;
      const b2 = bytes[i + 2] ?? 0;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
      i += 3;
    } else {
      const b1 = bytes[i + 1] ?? 0;
      const b2 = bytes[i + 2] ?? 0;
      const b3 = bytes[i + 3] ?? 0;
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      out += String.fromCodePoint(cp);
      i += 4;
    }
  }
  return out;
}

/** UTF-8 safe base64 encode — no atob/btoa/Buffer dependency. */
export function base64Encode(input: string): string {
  const bytes = utf8Encode(input);
  let result = "";
  let i = 0;
  for (; i + 3 <= bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    result +=
      BASE64_CHARS[(n >> 18) & 63] +
      BASE64_CHARS[(n >> 12) & 63] +
      BASE64_CHARS[(n >> 6) & 63] +
      BASE64_CHARS[n & 63];
  }
  const remaining = bytes.length - i;
  if (remaining === 1) {
    const n = bytes[i]! << 16;
    result += BASE64_CHARS[(n >> 18) & 63] + BASE64_CHARS[(n >> 12) & 63] + "==";
  } else if (remaining === 2) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8);
    result +=
      BASE64_CHARS[(n >> 18) & 63] +
      BASE64_CHARS[(n >> 12) & 63] +
      BASE64_CHARS[(n >> 6) & 63] +
      "=";
  }
  return result;
}

/** UTF-8 safe base64 decode — no atob/btoa/Buffer dependency. Tolerates
 *  base64url characters ('-'/'_') and missing padding. */
export function base64Decode(b64: string): string {
  const clean = b64.replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "");
  const bytes: number[] = [];
  let i = 0;
  for (; i + 4 <= clean.length; i += 4) {
    const n =
      (BASE64_CHARS.indexOf(clean[i]!) << 18) |
      (BASE64_CHARS.indexOf(clean[i + 1]!) << 12) |
      (BASE64_CHARS.indexOf(clean[i + 2]!) << 6) |
      BASE64_CHARS.indexOf(clean[i + 3]!);
    bytes.push((n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff);
  }
  const remainder = clean.length - i;
  if (remainder === 2) {
    const n =
      (BASE64_CHARS.indexOf(clean[i]!) << 18) | (BASE64_CHARS.indexOf(clean[i + 1]!) << 12);
    bytes.push((n >> 16) & 0xff);
  } else if (remainder === 3) {
    const n =
      (BASE64_CHARS.indexOf(clean[i]!) << 18) |
      (BASE64_CHARS.indexOf(clean[i + 1]!) << 12) |
      (BASE64_CHARS.indexOf(clean[i + 2]!) << 6);
    bytes.push((n >> 16) & 0xff, (n >> 8) & 0xff);
  }
  return utf8Decode(bytes);
}

/** A rotating bearer is not a new owner; a fresh login generation/resource is. */
export function companionScopeKey(owner: { generation: number; userId: string | null; tenantId: string | null }, resource = "list"): string {
  return JSON.stringify([owner.generation, owner.userId, owner.tenantId, resource]);
}
