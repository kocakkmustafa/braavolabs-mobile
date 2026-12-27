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
  /** ONY-15: content passes the relay only sealed (lib/sealedCompanion.ts). */
  sealed?: boolean;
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
  commandRisks?: unknown;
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

export type PanelAgentStatus = "idle" | "running" | "waiting" | "error" | "paused";
export type PanelEffort = "none" | "low" | "medium" | "high" | "max";

export interface PanelSnapshotAgent {
  id: string;
  name: string;
  role: string;
  managerId: string | null;
  /** `PROVIDER/model`, or null while the agent still needs a key or local model. */
  model: string | null;
  effort: PanelEffort | null;
  status: PanelAgentStatus;
  runsThisMonth: number;
}
export interface PanelSnapshotRoutine {
  /** Structured id (`rt_<uuid>`). Optional: snapshots from daemons that
   *  predate relay-snapshot 1c6e80d carry only the name. */
  id?: string;
  name: string;
  agentId: string;
  nextFireAt: string | null;
  lastOutcome: string | null;
}
/** Company panel from a local daemon (plan 2.7). OPT-IN: the relay only
 *  delivers it to a poll that passes `include=panel-snapshot`. Never carries
 *  prompts, transcripts or keys (relay protocol PanelSnapshotEventSchema). */
export interface PanelSnapshotEvent extends SessionEventBase {
  type: "panel-snapshot";
  company: { name: string };
  agents: PanelSnapshotAgent[];
  routines: PanelSnapshotRoutine[];
  month: { inputTokens: number; outputTokens: number };
}

/** Discriminated union of every event this app understands. The wire may
 *  carry more (a newer relay/daemon) — run raw poll pages through
 *  sanitizeSessionEvents() so unknown or malformed events are dropped. */
export type SessionEvent =
  | ApprovalRequestEvent
  | AgentTurnEvent
  | OutputEvent
  | AuditEvent
  | StatusEvent
  | PanelSnapshotEvent;

/** Event types every companion gets without opting in (relay BASE_EVENT_TYPES). */
export const BASE_EVENT_TYPES = ["approval-request", "agent-turn", "output", "audit", "status"] as const;
/** Opt-in event type name for the company panel snapshot. */
export const PANEL_SNAPSHOT = "panel-snapshot";

export interface RelayEventsPoll {
  events: SessionEvent[];
  lastSeq: number;
  ended: boolean;
  /** Sealed frames were asked for and kept back: this login has no live lasting phone key (ONY-15). */
  sealed?: "refused";
}

export type ControlCommand =
  | { type: "steer"; message: string; commandId?: string; turnId?: string }
  | { type: "approve"; actionId: string }
  | { type: "reject"; actionId: string }
  | { type: "kill"; commandId?: string };

/** The relay protocol's limit for one message. */
export const RELAY_MESSAGE_MAX = 4000;

// ─── Relay commands v2 (command receipts) ───────────────────────────────────
// Build flag, OFF unless exactly "1". Off: no ids are sent and nothing opts in.
export const RELAY_RECEIPTS = process.env.EXPO_PUBLIC_RELAY_RECEIPTS === "1";
export const RELAY_RECEIPT_EVENTS = ["turn", "command-receipt"] as const;
export const COMMAND_OUTCOMES = [
  "written", "signalled", "refused_stale_turn", "refused_not_running",
  "refused_busy", "refused_invalid", "write_failed",
  "refused_redacted", "refused_settings", "refused_not_steerable", "refused_program",
  // Told by the relay: the computer did not take it within 10 minutes.
  "refused_expired",
  // Certainly not run: the computer could not take it (write_failed: it may have run).
  "refused_not_taken",
] as const;
export type CommandOutcome = typeof COMMAND_OUTCOMES[number];

export type RelaySignal =
  | { type: "turn"; turnId: string | null }
  | { type: "command-receipt"; commandId: string; outcome: CommandOutcome; turnId?: string };

/** The turn and receipt events of a poll page, in order. They are opt-in and never rendered in the feed. */
export function relaySignals(events: readonly unknown[] | undefined | null): RelaySignal[] {
  const out: RelaySignal[] = [];
  for (const v of Array.isArray(events) ? events : []) {
    if (!isRec(v)) continue;
    if (v.type === "turn" && (v.turnId === null || isStr(v.turnId))) out.push({ type: "turn", turnId: v.turnId });
    else if (v.type === "command-receipt" && isStr(v.commandId) && (COMMAND_OUTCOMES as readonly unknown[]).includes(v.outcome)) {
      out.push({ type: "command-receipt", commandId: v.commandId, outcome: v.outcome as CommandOutcome, ...(isStr(v.turnId) ? { turnId: v.turnId } : {}) });
    }
  }
  return out;
}

export type TrackedCommand =
  | { type: "steer"; message: string; commandId: string; turnId?: string }
  | { type: "kill"; commandId: string };

/**
 * A command without an answer yet. `order`: when it was sent; `draft`: the field it came from; `polls`: how many more until its
 * silence is told; `readable`: not sent sealed, its words are only named then, never offered again (an older computer may have
 * run it and would run it twice); `told`: its silence was said, it is kept only for an answer that still comes.
 */
export type UnansweredCommand = { command: TrackedCommand; order: number; answered: boolean; draft: { text: string }; polls?: number; readable?: true; told?: true };
const MAX_UNANSWERED = 50;
let unanswered: { owner: string; sessions: Map<string, Map<string, UnansweredCommand>> } | null = null;

/**
 * The commands of a session that wait for an answer. Outside the screen on purpose: a refusal that comes after leaving it
 * must still find its words. Memory only, for one account at a time; signing out drops it.
 */
export function unansweredCommands(owner: { generation: number; userId: string | null; tenantId: string | null }, sessionId: string): Map<string, UnansweredCommand> {
  const name = JSON.stringify([owner.generation, owner.userId, owner.tenantId]);
  if (unanswered?.owner !== name) unanswered = { owner: name, sessions: new Map() };
  let commands = unanswered.sessions.get(sessionId);
  if (!commands) unanswered.sessions.set(sessionId, commands = new Map());
  while (commands.size > MAX_UNANSWERED) commands.delete(commands.keys().next().value!);
  return commands;
}
export function dropUnansweredCommands(): void {
  unanswered = null;
  steersChanged();
}

let onOpenSteers: ((open: boolean) => void) | null = null;
/** Hears whether any message waits for an answer whose absence was not said yet (lib/openMessage.ts). */
export function watchOpenSteers(listener: (open: boolean) => void): void { onOpenSteers = listener; }
export function steersChanged(): void {
  onOpenSteers?.([...(unanswered?.sessions.values() ?? [])].some(commands =>
    [...commands.values()].some(c => c.command.type === "steer" && !c.answered && !c.told)));
}

/** A steer that may have arrived although nobody answered it, and whose words still stand in the field. */
export type HeldSteer = Extract<TrackedCommand, { type: "steer" }>;

/**
 * Whether the field was emptied (or typed over from the first letter) since it held these words. What is typed after that
 * is meant anew, also when it says the same.
 */
export function typedAnew(words: string, text: string): boolean {
  const left = text.trim();
  return left !== words && left.length <= 1;
}

/**
 * Every action gets a new id. Only the message itself sent again, from the words that stayed in the field or came back
 * into it, is that command again, however late and in whatever turn: the computer may have done it, opened a turn with
 * it and only its answer was lost. The same words typed anew are a new command; the caller decides which it is.
 * A Stop is always new: a reused id would be swallowed as a repeat of the old one.
 */
export function trackedCommand(
  command: Extract<ControlCommand, { type: "steer" | "kill" }>,
  turnId: string | null,
  held: HeldSteer | null,
): TrackedCommand {
  if (held && command.type === "steer" && held.message === command.message) return held;
  // Unique, not secret: the relay only uses it to tell one action from another.
  const commandId = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12).padEnd(10, "0")}`;
  return command.type === "kill" ? { type: "kill", commandId }
    : { type: "steer", message: command.message, commandId, ...(turnId ? { turnId } : {}) };
}

// ─── Wire validation — unknown / malformed events are dropped, never rendered ──

const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStrOrNull = (v: unknown) => v === null || isStr(v);
const SESSION_STATES = new Set(["running", "idle", "ended"]);
const AGENT_STATUSES = new Set(["idle", "running", "waiting", "error", "paused"]);
const EFFORTS = new Set(["none", "low", "medium", "high", "max"]);

function isPanelAgent(v: unknown): v is PanelSnapshotAgent {
  return (
    isRec(v) && isStr(v.id) && isStr(v.name) && isStr(v.role) && isStrOrNull(v.managerId) &&
    isStrOrNull(v.model) && (v.effort === null || EFFORTS.has(v.effort as string)) &&
    AGENT_STATUSES.has(v.status as string) && isNum(v.runsThisMonth)
  );
}
function isPanelRoutine(v: unknown): v is PanelSnapshotRoutine {
  return (
    isRec(v) && (v.id === undefined || isStr(v.id)) && isStr(v.name) && isStr(v.agentId) &&
    isStrOrNull(v.nextFireAt) && isStrOrNull(v.lastOutcome)
  );
}

// A malformed or future review stays read-only. Never render its free text.
export function commandReview(event: ApprovalRequestEvent, cliSession: boolean) {
  const reserved = typeof event.kind === "string" && event.kind.startsWith("command-review.");
  if (!reserved && event.commandRisks === undefined) return null;
  const risks = event.commandRisks;
  if (!cliSession || event.kind !== "command-review.v1" ||
      !/^review_ap_[0-9a-f]{8}$/.test(event.actionId) ||
      event.dialogText !== "Review on computer only: " + event.actionId.slice(7) ||
      !Array.isArray(risks) || !risks.length || risks.length > 3 ||
      new Set(risks).size !== risks.length ||
      !risks.every(r => r === "destructive" || r === "secret" || r === "unknown")) {
    return { ref: "", destructive: false, secret: false, unknown: true };
  }
  return { ref: event.actionId.slice(7), destructive: risks.includes("destructive"),
    secret: risks.includes("secret"), unknown: risks.includes("unknown") };
}

/** True when `v` is an event this app knows, with the fields it needs. */
export function isKnownSessionEvent(v: unknown): v is SessionEvent {
  if (!isRec(v) || !isNum(v.seq)) return false;
  switch (v.type) {
    case "approval-request":
      return isStr(v.actionId) && isStr(v.dialogText);
    case "agent-turn":
    case "audit":
      return isStr(v.summary);
    case "output":
      return isStr(v.textB64);
    case "status":
      return SESSION_STATES.has(v.state as string);
    case "panel-snapshot":
      return (
        isRec(v.company) && isStr(v.company.name) &&
        Array.isArray(v.agents) && v.agents.every(isPanelAgent) &&
        Array.isArray(v.routines) && v.routines.every(isPanelRoutine) &&
        isRec(v.month) && isNum(v.month.inputTokens) && isNum(v.month.outputTokens)
      );
    default:
      return false;
  }
}

/** Keep only events this app understands. A newer relay or daemon may send
 *  event types (or shapes) this build predates — they are skipped, so they
 *  can never crash a reducer or render as garbage. The poll cursor still
 *  advances past them (nextPollAfter uses the page's lastSeq). */
export function sanitizeSessionEvents(events: readonly unknown[] | undefined | null): SessionEvent[] {
  if (!Array.isArray(events)) return [];
  return events.filter(isKnownSessionEvent);
}

/** Events the raw companion feed renders (no opt-in types like panel-snapshot). */
export function isBaseSessionEvent(event: SessionEvent): boolean {
  return (BASE_EVENT_TYPES as readonly string[]).includes(event.type);
}

// ─── Command builders — one seam so every caller sends the exact wire shape ──

export function steerCommand(message: string): Extract<ControlCommand, { type: "steer" }> {
  return { type: "steer", message };
}
export function approveCommand(actionId: string): ControlCommand {
  return { type: "approve", actionId };
}
export function rejectCommand(actionId: string): ControlCommand {
  return { type: "reject", actionId };
}
export function killCommand(): Extract<ControlCommand, { type: "kill" }> {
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
  // Also de-duplicates WITHIN the incoming page (first occurrence wins) — a
  // page that repeats a seq must not render the same chunk twice.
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
      return commandReview(event, false) ? "Review on computer only" : event.dialogText;
    case "agent-turn":
      return event.summary;
    case "audit":
      return event.summary;
    case "status":
      return event.state;
    case "output":
      return base64Decode(event.textB64);
    case "panel-snapshot":
      return event.company.name;
    default:
      // A type this build does not know (see sanitizeSessionEvents).
      return "";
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

/** Base64 -> raw bytes (no UTF-8 interpretation). Tolerates base64url
 *  characters ('-'/'_') and missing padding. Exported so a stream of chunks
 *  can be joined at the BYTE level before decoding (lib/relayChat.ts) — a
 *  multi-byte character split across two chunks would otherwise decode as
 *  garbage on both sides of the split. */
export function base64ToBytes(b64: string): number[] {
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
  return bytes;
}

/** UTF-8 safe base64 decode — no atob/btoa/Buffer dependency. Tolerates
 *  base64url characters ('-'/'_') and missing padding. */
export function base64Decode(b64: string): string {
  return utf8Decode(base64ToBytes(b64));
}

/** A rotating bearer is not a new owner; a fresh login generation/resource is. */
export function companionScopeKey(owner: { generation: number; userId: string | null; tenantId: string | null }, resource = "list"): string {
  return JSON.stringify([owner.generation, owner.userId, owner.tenantId, resource]);
}

/**
 * Sessions (companionScopeKey) whose Stop is on its way. Outside the screens on purpose: leaving and reopening a
 * session, or opening it as a chat, must not let another command overtake its Stop.
 */
export const stopsOnTheWay = (() => {
  const keys = new Set<string>(), watchers = new Set<() => void>();
  const tell = () => watchers.forEach(fn => fn());
  return {
    has: (key: string) => keys.has(key),
    add: (key: string) => { keys.add(key); tell(); },
    delete: (key: string) => { keys.delete(key); tell(); },
    /** A screen showing the session draws its buttons again. */
    watch: (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; },
  };
})();

// Account records and session-bound phone enrollment only. No presence inference.
export const SESSION_DIAGNOSTICS = false;
