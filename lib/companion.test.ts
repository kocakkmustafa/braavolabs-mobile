import { describe, it, expect } from "vitest";
import {
  commandReview,
  sanitizeSessionEvents,
  approveCommand,
  base64Decode,
  base64Encode,
  killCommand,
  mergeSessionEvents,
  nextPollAfter,
  rejectCommand,
  relayStatusTone,
  shouldStopPolling,
  steerCommand,
  summarizeEvent,
  type SessionEvent,
} from "./companion";

describe("base64Encode / base64Decode (UTF-8 safe, no atob/Buffer)", () => {
  it("matches known RFC 4648 test vectors", () => {
    expect(base64Encode("")).toBe("");
    expect(base64Encode("f")).toBe("Zg==");
    expect(base64Encode("fo")).toBe("Zm8=");
    expect(base64Encode("foo")).toBe("Zm9v");
    expect(base64Encode("foob")).toBe("Zm9vYg==");
    expect(base64Encode("fooba")).toBe("Zm9vYmE=");
    expect(base64Encode("foobar")).toBe("Zm9vYmFy");
  });

  it("decodes the same known vectors back", () => {
    expect(base64Decode("Zg==")).toBe("f");
    expect(base64Decode("Zm9vYmFy")).toBe("foobar");
    expect(base64Decode("")).toBe("");
  });

  it("round-trips ASCII terminal-ish text", () => {
    const text = "$ pnpm test\n✓ 12 passed\n";
    expect(base64Decode(base64Encode(text))).toBe(text);
  });

  it("round-trips multi-byte UTF-8 (Turkish + emoji)", () => {
    const text = "İşlem tamamlandı ✅ — çalıştırma bitti 🚀";
    expect(base64Decode(base64Encode(text))).toBe(text);
  });

  it("tolerates base64url characters and missing padding", () => {
    const encoded = base64Encode("subject>predicate?"); // forces '+'/'/' in std alphabet territory
    const urlish = encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(base64Decode(urlish)).toBe("subject>predicate?");
  });
});

describe("command builders — exact wire shapes", () => {
  it("steerCommand", () => {
    expect(steerCommand("focus on the failing test")).toEqual({
      type: "steer",
      message: "focus on the failing test",
    });
  });
  it("approveCommand", () => {
    expect(approveCommand("act-1")).toEqual({ type: "approve", actionId: "act-1" });
  });
  it("rejectCommand", () => {
    expect(rejectCommand("act-1")).toEqual({ type: "reject", actionId: "act-1" });
  });
  it("killCommand", () => {
    expect(killCommand()).toEqual({ type: "kill" });
  });
});

describe("poll bookkeeping", () => {
  it("nextPollAfter advances to lastSeq", () => {
    expect(nextPollAfter(0, { lastSeq: 5 })).toBe(5);
  });
  it("nextPollAfter ignores a non-finite lastSeq (keeps the cursor, no NaN poison)", () => {
    expect(nextPollAfter(7, { lastSeq: NaN })).toBe(7);
    expect(nextPollAfter(7, { lastSeq: Infinity })).toBe(7);
    expect(nextPollAfter(7, { lastSeq: undefined as unknown as number })).toBe(7);
  });

  it("nextPollAfter is monotonic — never regresses", () => {
    expect(nextPollAfter(10, { lastSeq: 3 })).toBe(10);
  });
  it("shouldStopPolling mirrors the server's `ended` flag", () => {
    expect(shouldStopPolling({ ended: true })).toBe(true);
    expect(shouldStopPolling({ ended: false })).toBe(false);
  });
});

function statusEvent(
  seq: number,
  state: "running" | "idle" | "ended" = "running",
): SessionEvent {
  return { sessionId: "s1", seq, ts: "2026-01-01T00:00:00.000Z", type: "status", state };
}

describe("mergeSessionEvents", () => {
  it("appends fresh events and sorts by seq", () => {
    const prev = [statusEvent(1)];
    const incoming = [statusEvent(2), statusEvent(3)];
    const merged = mergeSessionEvents(prev, incoming);
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("drops events whose seq was already seen (defensive against a retried/overlapping page)", () => {
    const prev = [statusEvent(1), statusEvent(2)];
    const incoming = [statusEvent(2), statusEvent(3)]; // seq 2 repeated
    const merged = mergeSessionEvents(prev, incoming);
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it("returns the same array reference when there is nothing new (no-op poll)", () => {
    const prev = [statusEvent(1)];
    expect(mergeSessionEvents(prev, [])).toBe(prev);
    expect(mergeSessionEvents(prev, [statusEvent(1)])).toBe(prev);
  });
});

describe("summarizeEvent — event -> short text mapping", () => {
  it("approval-request -> dialogText", () => {
    const e: SessionEvent = {
      sessionId: "s1",
      seq: 1,
      ts: "2026-01-01T00:00:00.000Z",
      type: "approval-request",
      actionId: "act-1",
      kind: "shell-command",
      dialogText: "Run `rm -rf dist/`?",
    };
    expect(summarizeEvent(e)).toBe("Run `rm -rf dist/`?");
  });

  it("agent-turn -> summary", () => {
    const e: SessionEvent = {
      sessionId: "s1",
      seq: 2,
      ts: "2026-01-01T00:00:00.000Z",
      type: "agent-turn",
      summary: "Reading changed files…",
    };
    expect(summarizeEvent(e)).toBe("Reading changed files…");
  });

  it("audit -> summary", () => {
    const e: SessionEvent = {
      sessionId: "s1",
      seq: 3,
      ts: "2026-01-01T00:00:00.000Z",
      type: "audit",
      summary: "Session started",
    };
    expect(summarizeEvent(e)).toBe("Session started");
  });

  it("status -> state", () => {
    expect(summarizeEvent(statusEvent(4, "ended"))).toBe("ended");
  });

  it("output -> base64-decoded text", () => {
    const e: SessionEvent = {
      sessionId: "s1",
      seq: 5,
      ts: "2026-01-01T00:00:00.000Z",
      type: "output",
      textB64: base64Encode("$ pnpm test\n"),
    };
    expect(summarizeEvent(e)).toBe("$ pnpm test\n");
  });
});

describe("relayStatusTone", () => {
  it("maps running -> cyan, idle/ended -> muted", () => {
    expect(relayStatusTone("running")).toBe("cyan");
    expect(relayStatusTone("idle")).toBe("muted");
    expect(relayStatusTone("ended")).toBe("muted");
  });
});

describe("unknown / malformed relay events are skipped safely", () => {
  it("sanitizeSessionEvents keeps known well-formed events only", async () => {
    const { sanitizeSessionEvents, isBaseSessionEvent } = await import("./companion");
    const raw = [
      { sessionId: "s", seq: 1, ts: "t", type: "status", state: "running" },
      { sessionId: "s", seq: 2, ts: "t", type: "brand-new-type", foo: 1 },
      { sessionId: "s", seq: 3, ts: "t", type: "agent-turn" }, // summary missing
      { sessionId: "s", seq: "4", ts: "t", type: "audit", summary: "x" }, // seq not a number
      { sessionId: "s", seq: 5, ts: "t", type: "audit", summary: "finding" },
      {
        sessionId: "s", seq: 6, ts: "t", type: "panel-snapshot", company: { name: "Acme" },
        agents: [{ id: "a", name: "A", role: "r", managerId: null, model: null, effort: null, status: "idle", runsThisMonth: 0 }],
        routines: [], month: { inputTokens: 1, outputTokens: 2 },
      },
      { sessionId: "s", seq: 7, ts: "t", type: "panel-snapshot", company: { name: "Bad" }, agents: [{ id: "a" }], routines: [], month: { inputTokens: 0, outputTokens: 0 } },
      null,
      42,
    ];
    const kept = sanitizeSessionEvents(raw);
    expect(kept.map((e) => e.seq)).toEqual([1, 5, 6]);
    expect(kept.filter(isBaseSessionEvent).map((e) => e.seq)).toEqual([1, 5]);
    expect(sanitizeSessionEvents(undefined)).toEqual([]);
  });

  it("summarizeEvent never throws and returns '' for a type it does not know", () => {
    const unknown = { sessionId: "s", seq: 1, ts: "t", type: "future" } as unknown as SessionEvent;
    expect(summarizeEvent(unknown)).toBe("");
  });
});

describe("mergeSessionEvents de-duplicates within one page", () => {
  it("keeps the first occurrence of a repeated seq in the incoming page", () => {
    const a: SessionEvent = { sessionId: "s", seq: 2, ts: "t", type: "audit", summary: "first" };
    const b: SessionEvent = { sessionId: "s", seq: 2, ts: "t", type: "audit", summary: "dup" };
    const merged = mergeSessionEvents([], [a, b]);
    expect(merged).toHaveLength(1);
    expect(summarizeEvent(merged[0]!)).toBe("first");
  });
});

describe("read-only command review", () => {
  const event = { type: "approval-request" as const, sessionId: "s", seq: 1, ts: "",
    actionId: "review_ap_12345678", kind: "command-review.v1",
    dialogText: "Review on computer only: ap_12345678", commandRisks: ["secret", "destructive"] };
  it("retains both warnings through the poll boundary", () => {
    const [card] = sanitizeSessionEvents([event]);
    if (card.type !== "approval-request") throw new Error("missing card");
    expect(commandReview(card, true)).toEqual({ ref: "ap_12345678", destructive: true, secret: true, unknown: false });
    expect(commandReview(card, false)?.unknown).toBe(true);
    expect(commandReview({ ...card, actionId: "review_123", kind: "fetch", commandRisks: undefined }, true)).toBeNull();
  });
  it.each([{ kind: "command-review.v2" }, { commandRisks: ["safe"] }, { commandRisks: [] },
    { commandRisks: undefined }, { dialogText: "private toy" }, { actionId: "ap_12345678" }])("fails closed %j", patch => {
    expect(commandReview({ ...event, ...patch }, true)).toEqual({ ref: "", destructive: false, secret: false, unknown: true });
    expect(summarizeEvent({ ...event, ...patch })).not.toContain("toy");
  });
});
