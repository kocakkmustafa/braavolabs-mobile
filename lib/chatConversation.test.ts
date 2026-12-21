import { afterEach, describe, expect, it } from "vitest";
import {
  chatConversationsEnabled, conversationTotalKey, microUsdToDollars, parseConversationClosed,
  parseConversationId, parseConversationUsage,
} from "./chatConversation";

const ID = "11111111-2222-4333-8444-555555555555";
const matched = (over: Record<string, unknown> = {}) => ({
  version: "conversation-usage.v1", conversationId: ID, closed: true, status: "matched", final: true,
  openCalls: 0, totalMicroUsd: "12300", calls: 2, cancelled: 0, tokens: null, ...over,
});

describe("chat conversation flag", () => {
  const prior = process.env.EXPO_PUBLIC_CHAT_CONVERSATIONS;
  afterEach(() => {
    if (prior === undefined) Reflect.deleteProperty(process.env, "EXPO_PUBLIC_CHAT_CONVERSATIONS");
    else process.env.EXPO_PUBLIC_CHAT_CONVERSATIONS = prior;
  });
  it("is OFF unless exactly 1", () => {
    Reflect.deleteProperty(process.env, "EXPO_PUBLIC_CHAT_CONVERSATIONS");
    expect(chatConversationsEnabled()).toBe(false);
    for (const v of ["", "0", "true", "yes"]) { process.env.EXPO_PUBLIC_CHAT_CONVERSATIONS = v; expect(chatConversationsEnabled()).toBe(false); }
    process.env.EXPO_PUBLIC_CHAT_CONVERSATIONS = "1";
    expect(chatConversationsEnabled()).toBe(true);
  });
});

describe("open and close answers", () => {
  it("accepts only a uuid id", () => {
    expect(parseConversationId({ id: ID })).toBe(ID);
    for (const bad of [null, {}, { id: 5 }, { id: "x" }, { id: `${ID}/../x` }, "id"]) expect(parseConversationId(bad)).toBeNull();
  });
  it("close must echo the same id and closed true", () => {
    expect(parseConversationClosed({ id: ID, closed: true }, ID)).toBe(true);
    expect(parseConversationClosed({ id: ID, closed: false }, ID)).toBe(false);
    expect(parseConversationClosed({ id: "other", closed: true }, ID)).toBe(false);
    expect(parseConversationClosed(null, ID)).toBe(false);
  });
});

describe("micro USD display", () => {
  it("is exact, no float", () => {
    expect(microUsdToDollars("12300")).toBe("$0.0123");
    expect(microUsdToDollars("1")).toBe("$0.000001");
    expect(microUsdToDollars("1000000")).toBe("$1.00");
    expect(microUsdToDollars("1500000")).toBe("$1.50");
    expect(microUsdToDollars("123456789012345678")).toBe("$123456789012.345678");
    expect(microUsdToDollars("0")).toBe("$0.00");
  });
  it("rejects malformed", () => {
    for (const bad of ["", "-1", "1.5", "1e6", "abc", "1".repeat(21)]) expect(microUsdToDollars(bad)).toBeNull();
  });
});

describe("usage as the server returns it", () => {
  it("matched total", () => {
    expect(parseConversationUsage(matched(), ID)).toEqual({ kind: "total", usd: "$0.0123", calls: 2 });
  });
  it("unknown reasons pass through, never an amount", () => {
    const u = (reason: string) => ({ version: "conversation-usage.v1", conversationId: ID, closed: false, status: "unknown", reason, openCalls: 1, totalMicroUsd: null, calls: null, tokens: null });
    expect(parseConversationUsage(u("open"), ID)).toEqual({ kind: "unknown", reason: "open" });
    expect(parseConversationUsage(u("call-open"), ID)).toEqual({ kind: "unknown", reason: "call-open" });
    expect(parseConversationUsage(u("unreadable"), ID)).toEqual({ kind: "unknown", reason: "unreadable" });
    expect(parseConversationUsage(u("weird"), ID)).toEqual({ kind: "unknown", reason: "unreadable" });
  });
  it("anything doubtful is unknown, not zero", () => {
    const unk = { kind: "unknown", reason: "unreadable" };
    for (const bad of [
      null, "x", {}, matched({ version: "v2" }), matched({ conversationId: "other" }), matched({ closed: false }),
      matched({ final: false }), matched({ openCalls: 1 }), matched({ totalMicroUsd: null }), matched({ totalMicroUsd: 123 }),
      matched({ totalMicroUsd: "-5" }), matched({ totalMicroUsd: "1.5" }), matched({ status: "settled" }), matched({ calls: "2" }), matched({ calls: -1 }), matched({ calls: undefined }),
    ]) expect(parseConversationUsage(bad, ID)).toEqual(unk);
  });
  it("picks the display key", () => {
    expect(conversationTotalKey({ kind: "total", usd: "$1.00", calls: 1 })).toBe("chat.convTotal");
    expect(conversationTotalKey({ kind: "unknown", reason: "open" })).toBe("chat.convUnknown");
    expect(conversationTotalKey("failed")).toBe("chat.convFailed");
  });
});
