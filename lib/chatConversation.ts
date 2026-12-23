// EK1-04 c: the phone side of chat conversations (platform EK1-04 b, #813).
// Behind a build flag, OFF: with it off nothing here runs and chat sends exactly
// the bodies it always did. The server issues the conversation id and owns the
// total; the phone only echoes the id and shows what the server returns.

/** Build flag. Expo inlines EXPO_PUBLIC_* at build time; only "1" turns it on. */
export function chatConversationsEnabled(): boolean {
  return process.env.EXPO_PUBLIC_CHAT_CONVERSATIONS === "1";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /research/conversations → 201 {id}. Anything else is no usable id. */
export function parseConversationId(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const id = (raw as { id?: unknown }).id;
  return typeof id === "string" && UUID.test(id) ? id : null;
}

/** POST /research/conversations/:id/close → {id, closed: true}. */
export function parseConversationClosed(raw: unknown, id: string): boolean {
  if (!raw || typeof raw !== "object") return false;
  const r = raw as { id?: unknown; closed?: unknown };
  return r.id === id && r.closed === true;
}

export type ConversationTotal =
  | { kind: "total"; usd: string; calls: number }
  | { kind: "unknown"; reason: "open" | "call-open" | "unreadable" };

/** micro USD digits → "$0.0123" without floats; always at least two decimals, never rounded. */
export function microUsdToDollars(micro: string): string | null {
  if (!/^\d{1,20}$/.test(micro)) return null;
  const digits = micro.replace(/^0+(?=\d)/, "").padStart(7, "0");
  const whole = digits.slice(0, -6);
  let frac = digits.slice(-6).replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `$${whole}.${frac}`;
}

/**
 * conversation-usage.v1 exactly as the server returns it. Only a closed,
 * final, matched answer with a well-formed amount is a total; every other shape
 * (open, call-open, unreadable, malformed, a future version) is "unknown".
 * Never zero, never a guess.
 */
export function parseConversationUsage(raw: unknown, id: string): ConversationTotal {
  const unreadable: ConversationTotal = { kind: "unknown", reason: "unreadable" };
  if (!raw || typeof raw !== "object") return unreadable;
  const r = raw as Record<string, unknown>;
  if (r.version !== "conversation-usage.v1" || r.conversationId !== id) return unreadable;
  if (r.status === "unknown") {
    const reason = r.reason === "open" || r.reason === "call-open" ? r.reason : "unreadable";
    return { kind: "unknown", reason };
  }
  if (r.status !== "matched" || r.closed !== true || r.final !== true || r.openCalls !== 0) return unreadable;
  if (typeof r.totalMicroUsd !== "string") return unreadable;
  const usd = microUsdToDollars(r.totalMicroUsd);
  if (usd === null) return unreadable;
  if (typeof r.calls !== "number" || !Number.isSafeInteger(r.calls) || r.calls < 0) return unreadable; // doubtful shape is unknown, never "0 calls"
  const calls = r.calls;
  return { kind: "total", usd, calls };
}

/** i18n key for the line under the chat after the conversation is closed. */
export function conversationTotalKey(total: ConversationTotal | "failed" | "offline"): "chat.convTotal" | "chat.convUnknown" | "chat.convFailed" | "chat.errOfflineBlocked" {
  if (total === "offline") return "chat.errOfflineBlocked";
  if (total === "failed") return "chat.convFailed";
  return total.kind === "total" ? "chat.convTotal" : "chat.convUnknown";
}
