import { describe, expect, it } from "vitest";
import { base64Encode, base64ToBytes, base64Decode, type SessionEvent } from "./companion";
import {
  AWAIT_REPLY_TIMEOUT_MS,
  MAX_CHAT_MESSAGE_CHARS,
  buildDaemonChatView,
  canSendChat,
  canStopChat,
  chatCommandId,
  capSentEntries,
  daemonChatHost,
  MAX_STORED_SENT,
  newFindingEvents,
  parseFinding,
  parseStoredSentEntries,
  pressedAgain,
  serializeSentEntries,
  stepFindingWatch,
  decodeOutputChunks,
  isAwaitingStale,
  isDaemonChatSession,
  parseChatInput,
  splitDaemonChatSessions,
  STOP_ANSWER_TIMEOUT_MS,
  stopAnswerState,
  utf8DecodeTolerant,
  withoutSending,
  withReceipts,
  withoutUnsent,
  type LocalChatEntry,
} from "./relayChat";

const SID = "s1";
const ts = "2026-11-01T00:00:00.000Z";
const running = (seq: number): SessionEvent => ({ sessionId: SID, seq, ts, type: "status", state: "running" });
const idle = (seq: number): SessionEvent => ({ sessionId: SID, seq, ts, type: "status", state: "idle" });
const ended = (seq: number): SessionEvent => ({ sessionId: SID, seq, ts, type: "status", state: "ended" });
const out = (seq: number, text: string): SessionEvent => ({ sessionId: SID, seq, ts, type: "output", textB64: base64Encode(text) });
const turn = (seq: number, summary: string): SessionEvent => ({ sessionId: SID, seq, ts, type: "agent-turn", summary });
const msg = (id: string, text: string, afterSeq: number, at: number, extra: Partial<LocalChatEntry> = {}): LocalChatEntry => ({
  id, text, kind: "message", afterSeq, at, ...extra,
});

describe("daemon chat session recognition", () => {
  it("matches the Braavo chat label prefix only", () => {
    expect(isDaemonChatSession({ label: "Braavo chat · mac-mini" })).toBe(true);
    expect(isDaemonChatSession({ label: "  Braavo chat" })).toBe(true);
    expect(isDaemonChatSession({ label: "braavo CLI" })).toBe(false);
    expect(isDaemonChatSession({ label: "My Braavo chat" })).toBe(false);
    expect(isDaemonChatSession({})).toBe(false);
  });

  it("extracts the hostname from the label", () => {
    expect(daemonChatHost("Braavo chat · mac-mini.local")).toBe("mac-mini.local");
    expect(daemonChatHost("Braavo chat - studio")).toBe("studio");
    expect(daemonChatHost("Braavo chat")).toBeNull();
    expect(daemonChatHost(undefined)).toBeNull();
  });

  it("puts chats first (newest first) and keeps other sessions in order", () => {
    const sessions = [
      { id: "a", label: "Desktop", createdAt: "2026-11-01T01:00:00Z" },
      { id: "b", label: "Braavo chat · old", createdAt: "2026-10-01T00:00:00Z" },
      { id: "c", label: "braavo CLI", createdAt: "2026-11-01T02:00:00Z" },
      { id: "d", label: "Braavo chat · new", createdAt: "2026-11-01T00:00:00Z" },
    ];
    const { chats, others } = splitDaemonChatSessions(sessions);
    expect(chats.map((s) => s.id)).toEqual(["d", "b"]);
    expect(others.map((s) => s.id)).toEqual(["a", "c"]);
  });
});

describe("parseChatInput", () => {
  it("rejects empty and whitespace-only input", () => {
    expect(parseChatInput("")).toEqual({ kind: "empty" });
    expect(parseChatInput("  \n\t ")).toEqual({ kind: "empty" });
  });

  it("sends trimmed plain messages", () => {
    expect(parseChatInput("  hello there \n")).toEqual({ kind: "message", wire: "hello there" });
  });

  it("caps at 4000 chars after trimming, matching the relay schema", () => {
    const exact = "x".repeat(MAX_CHAT_MESSAGE_CHARS);
    expect(parseChatInput(`  ${exact}  `)).toEqual({ kind: "message", wire: exact });
    expect(parseChatInput(exact + "y")).toEqual({ kind: "too-long", length: 4001, max: 4000 });
  });

  it("recognises /new as a whole-message command only", () => {
    expect(parseChatInput("/new")).toEqual({ kind: "new", wire: "/new" });
    expect(parseChatInput(" /NEW ")).toEqual({ kind: "new", wire: "/new" });
    expect(parseChatInput("/new please")).toEqual({ kind: "message", wire: "/new please" });
    expect(parseChatInput("start /new")).toEqual({ kind: "message", wire: "start /new" });
  });

  it("recognises /model PROVIDER/model, upper-cases the provider (daemon rule) and normalises spacing", () => {
    expect(parseChatInput("/model anthropic/claude-sonnet-5")).toEqual({
      kind: "model", model: "ANTHROPIC/claude-sonnet-5", wire: "/model ANTHROPIC/claude-sonnet-5",
    });
    expect(parseChatInput("/model LM_STUDIO/qwen/qwen3-8b")).toMatchObject({ wire: "/model LM_STUDIO/qwen/qwen3-8b" });
    expect(parseChatInput("/Model   OLLAMA/llama3.2:3b ")).toEqual({
      kind: "model", model: "OLLAMA/llama3.2:3b", wire: "/model OLLAMA/llama3.2:3b",
    });
  });

  it("asks for usage on a malformed /model", () => {
    expect(parseChatInput("/model")).toEqual({ kind: "model-usage" });
    expect(parseChatInput("/model gpt-5")).toEqual({ kind: "model-usage" });
    expect(parseChatInput("/model /x")).toEqual({ kind: "model-usage" });
    expect(parseChatInput("/model a/b c")).toEqual({ kind: "model-usage" });
    expect(parseChatInput("/model open-ai/gpt")).toEqual({ kind: "model-usage" }); // daemon: [A-Z_]+
  });

  it("classifies the daemon's company commands, lower-casing only the command word", () => {
    expect(parseChatInput("/company")).toEqual({ kind: "company", wire: "/company" });
    expect(parseChatInput("/Findings market-analyst")).toEqual({ kind: "company", wire: "/findings market-analyst" });
    expect(parseChatInput("/run  Competitor Watch ")).toEqual({ kind: "company", wire: "/run Competitor Watch" });
    expect(parseChatInput("/PAUSE Market Analyst")).toEqual({ kind: "company", wire: "/pause Market Analyst" });
    expect(parseChatInput("/resume Social")).toEqual({ kind: "company", wire: "/resume Social" });
    expect(parseChatInput("/companyx")).toEqual({ kind: "message", wire: "/companyx" });
  });

  it("awaits the reply to a company command like a normal message", () => {
    expect(buildDaemonChatView([idle(3)], [msg("c", "/company", 3, 5, { kind: "company" })]).awaitingReply).toBe(true);
  });

  it("leaves other slash text as a normal message", () => {
    expect(parseChatInput("/models")).toEqual({ kind: "message", wire: "/models" });
    expect(parseChatInput("/help")).toEqual({ kind: "message", wire: "/help" });
  });
});

describe("output chunk decoding", () => {
  it("base64Decode is unchanged after extracting base64ToBytes", () => {
    expect(base64Decode(base64Encode("İşlem ✅ 🚀"))).toBe("İşlem ✅ 🚀");
    expect(base64ToBytes("Zm9v")).toEqual([0x66, 0x6f, 0x6f]);
  });

  it("joins chunks at the byte level so a split multi-byte char survives", () => {
    const bytes = base64ToBytes(base64Encode("é🚀"));
    // Split mid-way through both characters.
    const toB64 = (bs: number[]) => {
      // Encode raw bytes via latin-1 string trick is not UTF-8 safe, so build manually.
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      let s = "";
      for (let i = 0; i < bs.length; i += 3) {
        const n = (bs[i]! << 16) | ((bs[i + 1] ?? 0) << 8) | (bs[i + 2] ?? 0);
        s += chars[(n >> 18) & 63]! + chars[(n >> 12) & 63]!;
        s += i + 1 < bs.length ? chars[(n >> 6) & 63]! : "=";
        s += i + 2 < bs.length ? chars[n & 63]! : "=";
      }
      return s;
    };
    const a = toB64(bytes.slice(0, 1));
    const b = toB64(bytes.slice(1, 4));
    const c = toB64(bytes.slice(4));
    expect(decodeOutputChunks([a, b, c])).toBe("é🚀");
    // While streaming, an incomplete tail is held back, not garbled.
    expect(decodeOutputChunks([a, b], true)).toBe("é");
    expect(decodeOutputChunks([a], true)).toBe("");
  });

  it("replaces invalid bytes with U+FFFD without swallowing neighbours", () => {
    expect(utf8DecodeTolerant([0x61, 0xff, 0x62])).toBe("a�b");
    expect(utf8DecodeTolerant([0xc3, 0x41])).toBe("�A");
    expect(utf8DecodeTolerant([0xc0, 0x80])).toBe("��"); // overlong lead
    expect(utf8DecodeTolerant([0xed, 0xa0, 0x80])).toBe("�"); // surrogate
    expect(utf8DecodeTolerant([0x61, 0xe2, 0x82])).toBe("a�"); // truncated, not streaming
    expect(utf8DecodeTolerant([0x61, 0xe2, 0x82], true)).toBe("a"); // truncated, streaming
  });
});

describe("buildDaemonChatView", () => {
  it("is empty and idle with no events", () => {
    const v = buildDaemonChatView([], []);
    expect(v).toEqual({ bubbles: [], running: false, awaitingReply: false, awaitingSince: null, lastSeq: 0 });
  });

  it("streams a live answer from output chunks while running", () => {
    const v = buildDaemonChatView([idle(1), running(2), out(3, "Hel"), out(4, "lo")], [msg("u1", "hi", 1, 10)]);
    expect(v.running).toBe(true);
    expect(v.awaitingReply).toBe(false);
    expect(v.bubbles).toEqual([
      { kind: "user", id: "u1", text: "hi", command: null, failed: false },
      { kind: "assistant", id: "a2", seq: 2, text: "Hello", state: "streaming", partial: "" },
    ]);
  });

  it("finalises the bubble with the agent-turn summary and goes idle", () => {
    const v = buildDaemonChatView(
      [running(2), out(3, "Hello wor"), out(4, "ld!"), turn(5, "Hello world!"), idle(6)],
      [msg("u1", "hi", 1, 10)],
    );
    expect(v.running).toBe(false);
    expect(v.lastSeq).toBe(6);
    expect(v.bubbles[1]).toEqual({ kind: "assistant", id: "a2", seq: 2, text: "Hello world!", state: "done", partial: "" });
  });

  it("prefers the streamed text when the summary was cut at the 4000 cap", () => {
    const full = "a".repeat(5000);
    const cut = full.slice(0, MAX_CHAT_MESSAGE_CHARS);
    const v = buildDaemonChatView([running(1), out(2, full), turn(3, cut), idle(4)], []);
    expect(v.bubbles[0]).toMatchObject({ text: full, state: "done" });
  });

  it("uses the summary when it differs from the stream (e.g. redaction)", () => {
    const v = buildDaemonChatView([running(1), out(2, "key sk-abc"), turn(3, "key «redacted»"), idle(4)], []);
    expect(v.bubbles[0]).toMatchObject({ text: "key «redacted»", state: "done" });
  });

  it("marks error: summaries as failed and keeps the partial", () => {
    const v = buildDaemonChatView([running(1), out(2, "Part"), turn(3, "error: provider timeout"), idle(4)], []);
    expect(v.bubbles[0]).toEqual({
      kind: "assistant", id: "a1", seq: 1, text: "error: provider timeout", state: "error", partial: "Part",
    });
    const v2 = buildDaemonChatView([running(1), turn(2, "Error: setup required — run braavo keys add")], []);
    expect(v2.bubbles[0]).toMatchObject({ state: "error", partial: "" });
  });

  it("closes a turn that went idle without agent-turn as stopped (kill)", () => {
    const v = buildDaemonChatView([running(1), out(2, "Long ans"), idle(3)], []);
    expect(v.running).toBe(false);
    expect(v.bubbles[0]).toMatchObject({ text: "Long ans", state: "stopped" });
  });

  it("is order-independent and drops duplicate seqs (retried / out-of-order pages)", () => {
    const inOrder = [running(1), out(2, "A"), out(3, "B"), out(4, "C"), turn(5, "ABC"), idle(6)];
    const shuffled = [out(4, "C"), idle(6), running(1), out(3, "B"), turn(5, "ABC"), out(2, "A"), out(3, "B")];
    expect(buildDaemonChatView(shuffled, [])).toEqual(buildDaemonChatView(inOrder, []));
    // A duplicate chunk inside one page is rendered once while streaming.
    expect(buildDaemonChatView([running(1), out(2, "A"), out(2, "A"), out(3, "B")], []).bubbles[0]).toMatchObject({ text: "AB" });
    const live = buildDaemonChatView([out(3, "B"), running(1), out(2, "A")], []);
    expect(live.bubbles[0]).toMatchObject({ text: "AB", state: "streaming" });
  });

  it("opens a turn for history that starts mid-turn after a reconnect", () => {
    const v = buildDaemonChatView([out(40, "…tail"), turn(41, "full answer"), idle(42)], []);
    expect(v.bubbles).toHaveLength(1);
    expect(v.bubbles[0]).toMatchObject({ seq: 40, text: "full answer", state: "done" });
  });

  it("interleaves user messages and answers by afterSeq across turns", () => {
    const events = [idle(1), running(2), turn(3, "one"), idle(4), running(5), turn(6, "two"), idle(7)];
    const local = [msg("u2", "second", 4, 20), msg("u1", "first", 1, 10)];
    const v = buildDaemonChatView(events, local);
    expect(v.bubbles.map((b) => (b.kind === "user" ? `u:${b.text}` : `a:${b.text}`))).toEqual([
      "u:first", "a:one", "u:second", "a:two",
    ]);
  });

  it("awaits a reply until the daemon reacts, then stops awaiting", () => {
    const local = [msg("u1", "hi", 4, 1000)];
    const waiting = buildDaemonChatView([idle(4)], local);
    expect(waiting.awaitingReply).toBe(true);
    expect(waiting.awaitingSince).toBe(1000);
    const started = buildDaemonChatView([idle(4), running(5)], local);
    expect(started.awaitingReply).toBe(false);
    expect(started.running).toBe(true);
  });

  it("does not await a reply for commands or failed sends", () => {
    expect(buildDaemonChatView([], [msg("c", "/new", 0, 1, { kind: "new" })]).awaitingReply).toBe(false);
    expect(buildDaemonChatView([], [msg("f", "hi", 0, 1, { failed: true })]).awaitingReply).toBe(false);
    const v = buildDaemonChatView([], [msg("c", "/model a/b", 0, 1, { kind: "model" })]);
    expect(v.bubbles[0]).toMatchObject({ kind: "user", command: "model" });
  });

  it("treats a session end as final: stops a streaming turn and never runs", () => {
    const v = buildDaemonChatView([running(1), out(2, "partial"), ended(3)], [msg("u", "x", 0, 1)]);
    expect(v.running).toBe(false);
    expect(v.bubbles[1]).toMatchObject({ state: "stopped", text: "partial" });
    const v2 = buildDaemonChatView([running(1), out(2, "partial")], [], { ended: true });
    expect(v2.running).toBe(false);
    expect(v2.bubbles[0]).toMatchObject({ state: "stopped" });
  });

  it("skips event types it does not know and malformed known events, safely", () => {
    const unknown = [
      running(1),
      { sessionId: SID, seq: 2, ts, type: "future-thing", payload: { x: 1 } },
      { sessionId: SID, seq: 3, ts, type: "output" }, // textB64 missing
      { sessionId: SID, seq: 4, ts, type: "status", state: "sleeping" },
      null,
      "garbage",
      out(5, "ok"),
      turn(6, "ok"),
      idle(7),
    ] as unknown as SessionEvent[];
    const v = buildDaemonChatView(unknown, []);
    expect(v.bubbles).toEqual([{ kind: "assistant", id: "a1", seq: 1, text: "ok", state: "done", partial: "" }]);
    expect(v.running).toBe(false);
  });

  it("ignores panel-snapshot events in the chat timeline", () => {
    const snap = {
      sessionId: SID, seq: 2, ts, type: "panel-snapshot", company: { name: "Acme" }, agents: [], routines: [],
      month: { inputTokens: 0, outputTokens: 0 },
    } as SessionEvent;
    expect(buildDaemonChatView([idle(1), snap], []).bubbles).toEqual([]);
  });

  it("ignores audit and approval-request events", () => {
    const v = buildDaemonChatView(
      [
        { sessionId: SID, seq: 1, ts, type: "audit", summary: "x" },
        { sessionId: SID, seq: 2, ts, type: "approval-request", actionId: "a", kind: "k", dialogText: "d" },
      ],
      [],
    );
    expect(v.bubbles).toEqual([]);
    expect(v.lastSeq).toBe(2);
  });
});

describe("composer gating", () => {
  const base = { running: false, awaitingReply: false, awaitingSince: null };

  it("allows sending when idle and blocks while running or ended", () => {
    expect(canSendChat(base, false, 0)).toBe(true);
    expect(canSendChat({ ...base, running: true }, false, 0)).toBe(false);
    expect(canSendChat(base, true, 0)).toBe(false);
  });

  it("blocks while awaiting, unblocks once the wait goes stale", () => {
    const waiting = { running: false, awaitingReply: true, awaitingSince: 1000 };
    expect(canSendChat(waiting, false, 1000 + AWAIT_REPLY_TIMEOUT_MS - 1)).toBe(false);
    expect(isAwaitingStale(waiting, 1000 + AWAIT_REPLY_TIMEOUT_MS)).toBe(true);
    expect(canSendChat(waiting, false, 1000 + AWAIT_REPLY_TIMEOUT_MS)).toBe(true);
  });

  it("offers stop only while a turn is in flight or awaited", () => {
    expect(canStopChat(base, false)).toBe(false);
    expect(canStopChat({ ...base, running: true }, false)).toBe(true);
    expect(canStopChat({ ...base, awaitingReply: true }, false)).toBe(true);
    expect(canStopChat({ ...base, running: true }, true)).toBe(false);
  });
});

describe("sent-message persistence helpers", () => {
  it("round-trips entries and caps at MAX_STORED_SENT (newest kept)", () => {
    const many = Array.from({ length: MAX_STORED_SENT + 5 }, (_, i) => msg(`u${i}`, `m${i}`, i, i));
    const capped = capSentEntries(many);
    expect(capped).toHaveLength(MAX_STORED_SENT);
    expect(capped[0]!.id).toBe("u5");
    expect(parseStoredSentEntries(serializeSentEntries(many))).toEqual(capped);
  });

  it("a message found still being sent has an unknown result; one that was settled, answered or never marked reads as stored", () => {
    const plain = msg("u1", "hi", 1, 1);
    const read = (entry: object, receipts = true) => parseStoredSentEntries(JSON.stringify([entry]), receipts)[0];
    expect(read({ ...plain, sending: true })).toEqual({ ...plain, failed: true, unconfirmed: true });
    expect(read({ ...plain, sending: true, receipt: "written" })).toEqual({ ...plain, receipt: "written" });
    expect(read({ ...plain, sending: true, failed: true, unconfirmed: false })).toEqual({ ...plain, failed: true, unconfirmed: false });
    expect(read(plain)).toEqual(plain);
    expect(read({ ...plain, sending: "yes" })).toEqual(plain);
    // The switch off: whatever is stored reads as before.
    expect(buildDaemonChatView([], [read({ ...plain, sending: true }, false)!]).bubbles[0]).toMatchObject({ failed: false });
    expect(read({ ...plain, sending: true }, false)).toEqual({ ...plain, sending: true });
  });

  it("the mark goes with the settled message only, and nothing else changes", () => {
    const [one, two] = [{ ...msg("u1", "a", 1, 1), sending: true as const }, { ...msg("u2", "b", 2, 2), sending: true as const }];
    expect(withoutSending([one, two], "u2")).toEqual([one, msg("u2", "b", 2, 2)]);
    const settled = [msg("u1", "a", 1, 1)];
    expect(withoutSending(settled, "u1")).toBe(settled);
  });

  it("drops corrupt storage instead of throwing", () => {
    expect(parseStoredSentEntries(null)).toEqual([]);
    expect(parseStoredSentEntries("{not json")).toEqual([]);
    expect(parseStoredSentEntries(JSON.stringify({ a: 1 }))).toEqual([]);
    const mixed = JSON.stringify([msg("ok", "hi", 1, 1), { id: 3 }, { ...msg("bad", "x", 1, 1), kind: "other" }]);
    expect(parseStoredSentEntries(mixed).map((e) => e.id)).toEqual(["ok"]);
  });
});

describe("findings (FK-14)", () => {
  const audit = (seq: number, summary: string): SessionEvent => ({ sessionId: SID, seq, ts, type: "audit", summary });

  it("returns only audit events newer than the cursor, oldest first, de-duplicated", () => {
    const events = [audit(9, "B: two"), out(3, "x"), audit(2, "A: one"), audit(9, "B: two"), audit(12, "C: three")];
    expect(newFindingEvents(events, 2).map((e) => e.seq)).toEqual([9, 12]);
    expect(newFindingEvents(events, 12)).toEqual([]);
    expect(newFindingEvents([{ type: "audit", seq: 1 }, null], 0)).toEqual([]); // malformed skipped
  });

  it("splits the agent title from the finding text", () => {
    expect(parseFinding("Market Analyst: 1 change: Pro plan 19 → 24")).toEqual({
      source: "Market Analyst", text: "1 change: Pro plan 19 → 24",
    });
    expect(parseFinding("  plain line  ")).toEqual({ source: null, text: "plain line" });
    expect(parseFinding(": leading")).toEqual({ source: null, text: ": leading" });
  });
});

describe("stepFindingWatch", () => {
  const audit = (seq: number, summary: string): SessionEvent => ({ sessionId: SID, seq, ts, type: "audit", summary });

  it("sets a silent baseline on first watch", () => {
    expect(stepFindingWatch(null, { events: [audit(3, "A: old")], lastSeq: 9 })).toEqual({ findings: [], nextSeen: 9 });
  });

  it("surfaces new findings and advances the cursor monotonically", () => {
    const r = stepFindingWatch(9, { events: [out(10, "x"), audit(11, "A: new")], lastSeq: 12 });
    expect(r.findings.map((f) => f.seq)).toEqual([11]);
    expect(r.nextSeen).toBe(12);
    expect(stepFindingWatch(12, { events: [], lastSeq: Number.NaN }).nextSeen).toBe(12);
    expect(stepFindingWatch(12, { events: [], lastSeq: 5 }).nextSeen).toBe(12);
  });
});

describe("receipts on the phone's messages (relay commands v2)", () => {
  const entry = (extra: Partial<LocalChatEntry> = {}): LocalChatEntry => ({ id: "u1", text: "go", kind: "message", afterSeq: 3, at: 1_000, commandId: "m-00000001", ...extra });

  it("the same words typed anew are a new message, also right after a send without an answer", () => {
    const lost = entry({ failed: true, unconfirmed: true });
    for (const [text, sent, again] of [["go", [lost], null], ["go", [lost], "u0"], ["other", [lost], "u1"], ["go", [entry()], "u1"], ["go", [{ ...lost, receipt: "write_failed" as const }], "u1"], ["go", [], "u1"]] as const) {
      const fresh = chatCommandId(text, [...sent], 0, again);
      expect(fresh.commandId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
      expect(fresh.commandId).not.toBe("m-00000001");
      expect(fresh.replaces).toBeUndefined();
    }
  });

  it("words given back keep their id also when a button was pressed in between", () => {
    const lost = entry({ failed: true, unconfirmed: true });
    expect(chatCommandId("go", [lost, entry({ id: "u2", text: "/run", at: 2_000, commandId: "m-00000002" })], 0, "u1")).toEqual({ commandId: "m-00000001", replaces: "u1" });
  });

  it("a button pressed again within a minute of its unanswered press is that press", () => {
    const lost = entry({ failed: true, unconfirmed: true });
    expect(chatCommandId("go", [lost], 0, pressedAgain([lost], 61_000)).replaces).toBe("u1");
    expect(chatCommandId("go", [lost], 0, pressedAgain([lost], 61_001)).replaces).toBeUndefined();
    expect(pressedAgain([], 1)).toBeNull();
  });

  it("words that came back into the field stay that message and take its bubble's place, but not after a Stop or an answer", () => {
    const lost = entry({ failed: true, unconfirmed: true });
    expect(chatCommandId("go", [lost], 0, "u1")).toEqual({ commandId: "m-00000001", replaces: "u1" });
    expect(chatCommandId("go", [lost], 1_500, "u1").replaces).toBeUndefined();
    expect(chatCommandId("other", [lost], 0, "u1").replaces).toBeUndefined();
    expect(chatCommandId("go", [{ ...lost, receipt: "written" }], 0, "u1").replaces).toBeUndefined();
  });

  it("a message that was not sent leaves the thread, the unanswered one it replaced comes back, an answered one stays", () => {
    const lost = entry({ failed: true, unconfirmed: true });
    const repeat = entry({ id: "u2" });
    const other = entry({ id: "u0", commandId: "m-00000000" });
    expect(withoutUnsent([other, repeat], "u2", lost)).toEqual([other, lost]);
    expect(withoutUnsent([other, repeat], "u2")).toEqual([other]);
    const answered = { ...repeat, receipt: "written" as const };
    expect(withoutUnsent([other, answered], "u2", lost)).toEqual([other, answered]);
  });

  it("a receipt marks its message only, and survives being stored", () => {
    const sent = [entry(), entry({ id: "u2", commandId: "m-00000002" })];
    expect(withReceipts(sent, [{ type: "turn", turnId: null }])).toBe(sent);
    const next = withReceipts(sent, [{ type: "command-receipt", commandId: "m-00000002", outcome: "write_failed" }]);
    expect(next[0]).toBe(sent[0]);
    expect(next[1]).toMatchObject({ failed: true, unconfirmed: true, receipt: "write_failed" });
    expect(parseStoredSentEntries(serializeSentEntries(next))).toEqual(next);
    // From a newer version: the message stays, without what this one does not know.
    expect(parseStoredSentEntries(JSON.stringify([{ ...entry(), receipt: "stopped" }, { ...entry(), commandId: 7 }]))).toEqual([entry(), { ...entry(), commandId: undefined }]);
  });

  it("a message nobody answered before the session ended is not known, never sent", () => {
    const ended = buildDaemonChatView([], [entry()], { ended: true }).bubbles[0];
    expect(ended).toMatchObject({ failed: true, unconfirmed: true });
    const two = [entry(), entry({ id: "u2", at: 2_000, afterSeq: 3 })];
    expect(buildDaemonChatView([out(4, "answer"), idle(5)], two, { ended: true }).bubbles.filter(b => b.kind === "user").map(b => b.kind === "user" && b.failed)).toEqual([true, false]);
    expect(buildDaemonChatView([], [entry({ receipt: "written" })], { ended: true }).bubbles[0]).toMatchObject({ failed: false });
    expect(buildDaemonChatView([], [entry({ commandId: undefined })], { ended: true }).bubbles[0]).toMatchObject({ failed: false });
  });

  it("a Stop is waiting, signalled, refused or not known; never stopped by itself", () => {
    const stop = { seq: 3, at: 1_000, commandId: "m-00000009" };
    expect(stopAnswerState(stop, [], 2_000)).toBe("waiting");
    expect(stopAnswerState({ ...stop, receipt: "signalled" }, [], 2_000)).toBe("signalled");
    expect(stopAnswerState({ ...stop, receipt: "signalled" }, [], 1_000 + STOP_ANSWER_TIMEOUT_MS)).toBe("unknown");
    expect(stopAnswerState({ ...stop, receipt: "write_failed" }, [], 2_000)).toBe("refused");
  });
});
