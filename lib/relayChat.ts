/**
 * Daemon chat over the relay (plan 1.4) — pure logic for chatting with the
 * user's OWN computer from the phone.
 *
 * The local daemon (`braavo daemon run --relay`) registers ONE relay session
 * labelled "Braavo chat · <hostname>" and answers with the user's own keys or
 * local models. The relay protocol is unchanged (contract: braavo CLI
 * docs/DAEMON-CHAT.md §4):
 *
 *   phone → daemon  steer { message }  one user turn (≤ 4000 chars);
 *                                       "/new" and "/model PROVIDER/model" are
 *                                       whole-message commands
 *                   kill               aborts the in-flight turn and the routines
 *                                       started with /run in this chat
 *   daemon → phone  status running → output { textB64 }* → agent-turn { summary }
 *                   → status idle      (summary starts with "error:" on failure)
 *
 * WHY PURE (same rule as lib/companion.ts): no react-native / expo imports,
 * so the event → chat reduction, the chunk decoder and the input parser are
 * unit-tested in node-env Vitest. app/companion/chat/[id].tsx only renders
 * what buildDaemonChatView returns.
 *
 * The cloud chat (app/chat, api.cascade) is a different path and is not
 * touched by anything here.
 */

import {
  COMMAND_OUTCOMES,
  RELAY_RECEIPTS,
  base64ToBytes,
  mergeSessionEvents,
  sanitizeSessionEvents,
  trackedCommand,
  type CommandOutcome,
  type RelaySignal,
  type AuditEvent,
  type RelaySession,
  type SessionEvent,
} from "./companion";

// ─── Recognising a daemon chat session ──────────────────────────────────────

/** Label prefix the daemon registers with (DAEMON-CHAT.md §4). */
export const DAEMON_CHAT_LABEL_PREFIX = "Braavo chat";

/** Server/daemon bound for one steer message (relay MAX_TEXT_LEN). */
export const MAX_CHAT_MESSAGE_CHARS = 4000;

export function isDaemonChatSession(session: Pick<RelaySession, "label" | "sealed">): boolean {
  // A sealed session has no label (ONY-15); one that claims both must not reach the chat, which sends readable text.
  return session.sealed !== true && (session.label ?? "").trimStart().startsWith(DAEMON_CHAT_LABEL_PREFIX);
}

/** "Braavo chat · mac-mini" → "mac-mini"; null when the label carries no host. */
export function daemonChatHost(label: string | undefined): string | null {
  if (!label) return null;
  const rest = label.trimStart().slice(DAEMON_CHAT_LABEL_PREFIX.length);
  const host = rest.replace(/^\s*[·\-–—:|]\s*/, "").trim();
  return host.length > 0 ? host : null;
}

/** Daemon chat sessions first (newest first), everything else after in its
 *  original order — the list screen puts chats at the top. */
export function splitDaemonChatSessions<T extends Pick<RelaySession, "label" | "createdAt">>(
  sessions: T[],
): { chats: T[]; others: T[] } {
  const chats = sessions
    .filter(isDaemonChatSession)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const others = sessions.filter((s) => !isDaemonChatSession(s));
  return { chats, others };
}

// ─── Composer input → wire message ──────────────────────────────────────────

export type ChatInput =
  | { kind: "empty" }
  | { kind: "too-long"; length: number; max: number }
  | { kind: "new"; wire: string }
  | { kind: "model"; model: string; wire: string }
  /** "/model" with a missing or malformed PROVIDER/model argument. */
  | { kind: "model-usage" }
  /** A daemon company command (/company, /findings, /run, /pause, /resume) —
   *  answered as a normal chat turn, never by a model (plan 2.7). */
  | { kind: "company"; wire: string }
  | { kind: "message"; wire: string };

const COMPANY_COMMAND = /^\/(company|findings|run|pause|resume)(?:\s+([\s\S]+))?$/i;

const MODEL_ID = /^([A-Za-z_]+)\/(\S{1,200})$/;

/**
 * Classify what the user typed. The length cap is checked on the trimmed
 * text — the relay schema is `z.string().trim().max(4000)`, so this is the
 * exact rule the server applies. Commands are recognised only as the WHOLE
 * message; the command word is case-insensitive and sent normalised. The
 * daemon only accepts upper-case provider ids (`/model ANTHROPIC/…`,
 * relay-chat.ts), so the provider part is upper-cased; the model is kept.
 */
export function parseChatInput(raw: string): ChatInput {
  const text = raw.trim();
  if (text.length === 0) return { kind: "empty" };
  if (text.length > MAX_CHAT_MESSAGE_CHARS) {
    return { kind: "too-long", length: text.length, max: MAX_CHAT_MESSAGE_CHARS };
  }
  if (/^\/new$/i.test(text)) return { kind: "new", wire: "/new" };
  const model = /^\/model(?:\s+([\s\S]*))?$/i.exec(text);
  if (model) {
    const id = MODEL_ID.exec((model[1] ?? "").trim());
    if (!id) return { kind: "model-usage" };
    const normalised = `${id[1]!.toUpperCase()}/${id[2]}`;
    return { kind: "model", model: normalised, wire: `/model ${normalised}` };
  }
  const company = COMPANY_COMMAND.exec(text);
  if (company) {
    // The daemon matches the command word in lower case; keep the argument.
    const arg = (company[2] ?? "").trim();
    return { kind: "company", wire: arg ? `/${company[1]!.toLowerCase()} ${arg}` : `/${company[1]!.toLowerCase()}` };
  }
  return { kind: "message", wire: text };
}

// ─── Output chunk decoding ──────────────────────────────────────────────────

/**
 * Tolerant UTF-8 decoder. Invalid bytes become U+FFFD instead of throwing or
 * swallowing neighbours. With `stream: true` an INCOMPLETE trailing sequence
 * is held back (not rendered) — the next chunk will complete it — so a live
 * answer never flashes a replacement character mid-word.
 */
export function utf8DecodeTolerant(bytes: number[], stream = false): string {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i]!;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
      continue;
    }
    let need: number;
    let cp: number;
    let min: number;
    if (b0 >= 0xc2 && b0 <= 0xdf) {
      need = 1; cp = b0 & 0x1f; min = 0x80;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      need = 2; cp = b0 & 0x0f; min = 0x800;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      need = 3; cp = b0 & 0x07; min = 0x10000;
    } else {
      out += "�";
      i += 1;
      continue;
    }
    let j = 1;
    let valid = true;
    for (; j <= need; j++) {
      const b = bytes[i + j];
      if (b === undefined) break;
      if ((b & 0xc0) !== 0x80) {
        valid = false;
        break;
      }
      cp = (cp << 6) | (b & 0x3f);
    }
    if (valid && j <= need) {
      // Ran out of bytes mid-sequence.
      if (stream) break;
      out += "�";
      break;
    }
    if (!valid) {
      out += "�";
      i += j; // resync at the offending byte
      continue;
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      out += "�";
    } else {
      out += String.fromCodePoint(cp);
    }
    i += need + 1;
  }
  return out;
}

/** Join base64 `output` chunks at the byte level, then decode once. */
export function decodeOutputChunks(chunksB64: string[], stream = false): string {
  const bytes: number[] = [];
  for (const chunk of chunksB64) {
    for (const b of base64ToBytes(chunk)) bytes.push(b);
  }
  return utf8DecodeTolerant(bytes, stream);
}

// ─── Event stream → chat view ───────────────────────────────────────────────

/** A message the phone sent. The relay does not echo user turns back as
 *  events, so these live on the phone only. `afterSeq` is the highest event
 *  seq seen when it was sent — the daemon's reply always has a higher seq,
 *  which is how the bubble is placed in the timeline. */
export interface LocalChatEntry {
  id: string;
  text: string;
  kind: "message" | "new" | "model" | "company";
  afterSeq: number;
  at: number;
  failed?: boolean;
  unconfirmed?: boolean;
  /** Relay commands v2 (RELAY_RECEIPTS): the id it was sent with, and what the computer answered to it. */
  commandId?: string;
  receipt?: CommandOutcome;
  /** With receipts: its request has not settled. Found on load, the app was closed meanwhile and the result is not known. */
  sending?: true;
}

/** The request of a message settled; the same array when there is nothing to change. */
export function withoutSending(sent: LocalChatEntry[], id: string): LocalChatEntry[] {
  return sent.some(e => e.id === id && e.sending) ? sent.map(e => {
    if (e.id !== id) return e;
    const { sending: _sending, ...rest } = e;
    return rest;
  }) : sent;
}

/**
 * The id for a message. `again`: the id of the unanswered bubble whose words came back into the field. Sent from there they
 * are that message again, however long it takes: they keep its id, so the computer does not do them twice, and take the
 * place of that bubble (`replaces`). Not after a Stop: that one may have ended the first. The same words typed anew are a
 * new message, also at once, as in the other chat (`trackedCommand`).
 */
export function chatCommandId(text: string, sent: LocalChatEntry[], stoppedAt = 0, again?: string | null): { commandId: string; replaces?: string } {
  // Also when something else went out in between, such as a button of the company panel.
  const first = sent.find(e => e.id === again);
  if (first?.commandId && first.text === text && first.unconfirmed && !first.receipt && first.at > stoppedAt)
    return { commandId: first.commandId, replaces: first.id };
  return { commandId: trackedCommand({ type: "steer", message: text }, null, null).commandId };
}

/**
 * A button of the company panel has no words that stay in a field. The same press soon after one without an answer is that
 * one again, so that nothing is started twice by impatience.
 */
export function pressedAgain(sent: LocalChatEntry[], now: number): string | null {
  const last = sent.at(-1);
  return last && now - last.at <= PRESS_AGAIN_MS ? last.id : null;
}
const PRESS_AGAIN_MS = 60_000;

/**
 * A message that did not go out after all leaves the thread. The unanswered one whose place it had taken (`replaced`) comes
 * back with its id, unless the computer has answered that id meanwhile.
 */
export function withoutUnsent(sent: LocalChatEntry[], id: string, replaced?: LocalChatEntry): LocalChatEntry[] {
  return sent.flatMap(entry => entry.id !== id || entry.receipt ? [entry] : replaced ? [replaced] : []);
}

/** The computer's receipts on the messages they answer; the same array when none of them does. */
export function withReceipts(sent: LocalChatEntry[], signals: RelaySignal[]): LocalChatEntry[] {
  let changed = false;
  const next = sent.map(entry => {
    const answer = entry.commandId && signals.find(s => s.type === "command-receipt" && s.commandId === entry.commandId);
    if (!answer || answer.type !== "command-receipt" || entry.receipt === answer.outcome) return entry;
    changed = true;
    const { failed: _failed, unconfirmed: _unconfirmed, ...rest } = entry;
    return { ...rest, receipt: answer.outcome,
      ...(answer.outcome === "written" ? {} : { failed: true, unconfirmed: answer.outcome === "write_failed" }) };
  });
  return changed ? next : sent;
}

export type AssistantState = "streaming" | "done" | "stopped" | "error";

export type ChatBubble =
  | {
      kind: "user";
      id: string;
      text: string;
      command: "new" | "model" | "company" | null;
      failed: boolean;
      unconfirmed?: boolean;
      receipt?: CommandOutcome;
    }
  | {
      kind: "assistant";
      id: string;
      /** First event seq of the turn — stable key across polls. */
      seq: number;
      /** Rendered answer (streamed text, or the final summary). */
      text: string;
      state: AssistantState;
      /** On "error": whatever streamed before the failure (may be ""). */
      partial: string;
    };

export interface DaemonChatView {
  bubbles: ChatBubble[];
  /** The daemon is working on a turn right now. */
  running: boolean;
  /** The last message was sent but the daemon has not reacted yet. */
  awaitingReply: boolean;
  /** `at` of the message being awaited (null when not awaiting). */
  awaitingSince: number | null;
  /** Highest event seq in the stream (0 when empty). */
  lastSeq: number;
}

/** An `agent-turn` summary is cut to 4000 chars by the daemon. When it is at
 *  (or right at) the cap and the streamed text is longer, the streamed text
 *  is the complete answer and wins. */
const TRUNCATION_HINT = MAX_CHAT_MESSAGE_CHARS - 16;

function isErrorSummary(summary: string): boolean {
  return summary.trimStart().toLowerCase().startsWith("error:");
}

interface OpenTurn {
  startSeq: number;
  chunks: string[];
}

/**
 * Reduce the relay event stream plus the phone's own sent messages into chat
 * bubbles. Pure and order-independent: events are de-duplicated and sorted by
 * `seq` first, so a retried poll, an out-of-order page, or a reconnect that
 * replays history from seq 0 always yields the same view.
 *
 * Turn rules (DAEMON-CHAT.md §4):
 *   - `status running` opens a turn; an `output` with no open turn opens one
 *     too (history may start mid-turn after a reconnect).
 *   - `output` chunks append, in seq order.
 *   - `agent-turn` closes the turn with the final answer; a summary starting
 *     with "error:" marks it failed.
 *   - `status idle|ended` closes a turn that got no `agent-turn` (stopped).
 *   - `audit` / `approval-request` are not chat content and are skipped.
 */
export function buildDaemonChatView(
  events: SessionEvent[],
  local: LocalChatEntry[],
  opts: { ended?: boolean } = {},
): DaemonChatView {
  // Unknown or malformed events (a newer relay/daemon) are skipped here.
  const ordered = mergeSessionEvents([], sanitizeSessionEvents(events));
  const assistant: Extract<ChatBubble, { kind: "assistant" }>[] = [];
  let open: OpenTurn | null = null;
  let lastState: "running" | "idle" | "ended" | null = null;
  let lastSeq = 0;

  const close = (turn: OpenTurn, state: AssistantState, summary?: string) => {
    const streamed = decodeOutputChunks(turn.chunks);
    let text = streamed;
    let partial = "";
    if (state === "error") {
      text = summary ?? streamed;
      partial = streamed;
    } else if (state === "done" && summary !== undefined) {
      text =
        summary.length >= TRUNCATION_HINT && streamed.length > summary.length ? streamed : summary;
    }
    assistant.push({ kind: "assistant", id: `a${turn.startSeq}`, seq: turn.startSeq, text, state, partial });
  };

  for (const ev of ordered) {
    lastSeq = Math.max(lastSeq, ev.seq);
    switch (ev.type) {
      case "status":
        lastState = ev.state;
        if (ev.state === "running") {
          if (!open) open = { startSeq: ev.seq, chunks: [] };
        } else if (open) {
          close(open, "stopped");
          open = null;
        }
        break;
      case "output":
        if (!open) open = { startSeq: ev.seq, chunks: [] };
        open.chunks.push(ev.textB64);
        break;
      case "agent-turn": {
        const turn = open ?? { startSeq: ev.seq, chunks: [] };
        close(turn, isErrorSummary(ev.summary) ? "error" : "done", ev.summary);
        open = null;
        break;
      }
      default:
        break;
    }
  }

  const ended = Boolean(opts.ended) || lastState === "ended";
  if (open) {
    if (ended) {
      close(open, "stopped");
    } else {
      // Still streaming: hold back an incomplete trailing UTF-8 sequence.
      assistant.push({
        kind: "assistant",
        id: `a${open.startSeq}`,
        seq: open.startSeq,
        text: decodeOutputChunks(open.chunks, true),
        state: "streaming",
        partial: "",
      });
    }
  }

  const running = !ended && (open !== null || lastState === "running");

  // Merge: an assistant turn sits at its first seq; a user message sits just
  // after the last event it had seen (afterSeq + 0.5). Ties keep send order.
  const keyed: { key: number; order: number; bubble: ChatBubble }[] = [];
  assistant.forEach((b, idx) => keyed.push({ key: b.seq, order: idx, bubble: b }));
  const sortedLocal = [...local].sort((a, b) => a.at - b.at);
  // The session is over and the computer said nothing at all about a message, up to the next one: it is not known, never "sent".
  const lost = new Set(!ended ? [] : sortedLocal.filter((entry, idx) => entry.commandId && !entry.receipt && !entry.failed &&
    !assistant.some(a => a.seq > entry.afterSeq && a.seq <= (sortedLocal[idx + 1]?.afterSeq ?? Infinity))));
  sortedLocal.forEach((entry, idx) =>
    keyed.push({
      key: entry.afterSeq + 0.5,
      order: assistant.length + idx,
      bubble: {
        kind: "user",
        id: entry.id,
        text: entry.text,
        command: entry.kind === "message" ? null : entry.kind,
        failed: Boolean(entry.failed) || lost.has(entry),
        unconfirmed: lost.has(entry) ? true : entry.unconfirmed,
        ...(entry.receipt ? { receipt: entry.receipt } : {}),
      },
    }),
  );
  keyed.sort((a, b) => a.key - b.key || a.order - b.order);

  // A company command gets a turn back too (text, no model), so it is awaited.
  const lastMessage = [...sortedLocal]
    .reverse()
    .find((e) => (e.kind === "message" || e.kind === "company") && !e.failed);
  const awaitingReply =
    !ended && !running && lastMessage !== undefined && lastSeq <= lastMessage.afterSeq;

  return {
    bubbles: keyed.map((k) => k.bubble),
    running,
    awaitingReply,
    awaitingSince: awaitingReply && lastMessage ? lastMessage.at : null,
    lastSeq,
  };
}

/** How long to wait for the daemon to react to a message before telling the
 *  user their computer may be offline (and letting them send again). */
export const AWAIT_REPLY_TIMEOUT_MS = 45_000;

export function isAwaitingStale(
  view: Pick<DaemonChatView, "awaitingReply" | "awaitingSince">,
  now: number,
  timeoutMs = AWAIT_REPLY_TIMEOUT_MS,
): boolean {
  return view.awaitingReply && view.awaitingSince !== null && now - view.awaitingSince >= timeoutMs;
}

/** Composer gating. Sending is blocked while a turn runs (the daemon runs one
 *  turn per conversation) and while a fresh message is still unanswered;
 *  a stale wait unblocks so a sleeping computer never locks the composer. */
export function canSendChat(
  view: Pick<DaemonChatView, "running" | "awaitingReply" | "awaitingSince">,
  ended: boolean,
  now: number,
): boolean {
  if (ended || view.running) return false;
  if (view.awaitingReply && !isAwaitingStale(view, now)) return false;
  return true;
}

/** The stop control is offered while a turn is in flight or being awaited. */
export function canStopChat(view: Pick<DaemonChatView, "running" | "awaitingReply">, ended: boolean): boolean {
  return !ended && (view.running || view.awaitingReply);
}

// ─── A Stop the relay accepted (MOB-07) ─────────────────────────────────────

/** The daemon answers a Stop within 10 s ("stopped", "not stopped", "not known yet"); after this the screen says it is not known. */
export const STOP_ANSWER_TIMEOUT_MS = 20_000;

export interface AcceptedStop {
  /** Last event seen when Stop was pressed. */
  seq: number;
  at: number;
  /** Relay commands v2: its id, and what the computer answered to it. */
  commandId?: string;
  receipt?: CommandOutcome;
}

/**
 * The last accepted Stop per session (companionScopeKey). Outside the screen on purpose: after leaving and reopening the
 * chat a Stop without an answer must still be told. The relay taking a Stop is not a stopped routine: an older command
 * line does not end a routine and says nothing.
 */
export const acceptedStops = new Map<string, AcceptedStop>();

/** The last event with which the computer closed a turn or said it is not running (0: none). */
export function lastStopAnswer(events: SessionEvent[]): number {
  return sanitizeSessionEvents(events).reduce((seq, e) =>
    e.type === "agent-turn" || (e.type === "status" && e.state !== "running") ? Math.max(seq, e.seq) : seq, 0);
}

/** What the screen says about a Stop. An answered Stop is forgotten by the screen: the relay keeps its events only for a while. */
export function stopAnswerState(stop: AcceptedStop | undefined, events: SessionEvent[], now: number): "none" | "waiting" | "signalled" | "refused" | "unknown" {
  if (!stop) return "none";
  // Refused, or not known to have arrived: something the turn said meanwhile does not make that a Stop.
  if (stop.receipt && stop.receipt !== "signalled") return "refused";
  if (lastStopAnswer(events) > stop.seq) return "none";
  if (stop.receipt === "signalled" && now - stop.at < STOP_ANSWER_TIMEOUT_MS) return "signalled";
  return now - stop.at >= STOP_ANSWER_TIMEOUT_MS ? "unknown" : "waiting";
}

// ─── Persisting the phone's sent messages ───────────────────────────────────

/** Per-session cap for sent messages kept on the device. */
export const MAX_STORED_SENT = 200;

export function capSentEntries(entries: LocalChatEntry[]): LocalChatEntry[] {
  return entries.length > MAX_STORED_SENT ? entries.slice(-MAX_STORED_SENT) : entries;
}

function isStoredEntry(v: unknown): v is LocalChatEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.id === "string" &&
    typeof e.text === "string" &&
    (e.kind === "message" || e.kind === "new" || e.kind === "model" || e.kind === "company") &&
    typeof e.afterSeq === "number" && Number.isFinite(e.afterSeq) &&
    typeof e.at === "number" && Number.isFinite(e.at) &&
    (e.failed === undefined || typeof e.failed === "boolean") &&
    (e.unconfirmed === undefined || typeof e.unconfirmed === "boolean")
  );
}

/** An id or receipt this version does not know is left out; the message stays. */
function knownFields({ commandId, receipt, ...stored }: LocalChatEntry, receipts: boolean): LocalChatEntry {
  const { sending, ...rest } = stored;
  const entry = !receipts ? stored : sending === true && !receipt && !rest.failed ? { ...rest, failed: true, unconfirmed: true } : rest;
  return { ...entry, ...(typeof commandId === "string" ? { commandId } : {}),
    ...((COMMAND_OUTCOMES as readonly unknown[]).includes(receipt) ? { receipt } : {}) };
}

/** Parse what lib/relayChatStorage.ts stored. Corrupt or foreign data yields
 *  [] (or just the valid entries) instead of throwing. */
export function parseStoredSentEntries(raw: string | null | undefined, receipts = RELAY_RECEIPTS): LocalChatEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return capSentEntries(parsed.filter(isStoredEntry).map(entry => knownFields(entry, receipts)));
  } catch {
    return [];
  }
}

export function serializeSentEntries(entries: LocalChatEntry[]): string {
  return JSON.stringify(capSentEntries(entries));
}

// ─── Findings (FK-14) ───────────────────────────────────────────────────────

/** `audit` events newer than `afterSeq`, oldest first. The daemon posts a
 *  finding as an audit line ("Market Analyst: 1 change: …"). */
export function newFindingEvents(events: readonly unknown[], afterSeq: number): AuditEvent[] {
  return mergeSessionEvents([], sanitizeSessionEvents(events)).filter(
    (e): e is AuditEvent => e.type === "audit" && e.seq > afterSeq,
  );
}

/** "Market Analyst: 1 change: price up" → { source: "Market Analyst",
 *  text: "1 change: price up" }. No "title: " prefix → source null. */
export function parseFinding(summary: string): { source: string | null; text: string } {
  const trimmed = summary.trim();
  const idx = trimmed.indexOf(": ");
  if (idx > 0 && idx <= 80) {
    return { source: trimmed.slice(0, idx).trim(), text: trimmed.slice(idx + 2).trim() };
  }
  return { source: null, text: trimmed };
}

/**
 * One watcher step for a daemon chat session. `seen` is the last finding seq
 * already surfaced (null = never watched on this device). The first watch
 * only sets the baseline — old findings are not replayed as new — and the
 * cursor always advances to the page's lastSeq.
 */
export function stepFindingWatch(
  seen: number | null,
  poll: { events: readonly unknown[]; lastSeq: number },
): { findings: AuditEvent[]; nextSeen: number } {
  const last = Number.isFinite(poll.lastSeq) ? poll.lastSeq : seen ?? 0;
  if (seen === null) return { findings: [], nextSeen: last };
  return { findings: newFindingEvents(poll.events, seen), nextSeen: Math.max(seen, last) };
}
