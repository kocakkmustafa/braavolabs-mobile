/** Pure helpers for the drawer's conversation list (Ilık Grafit M2). No RN imports. */

export type RecencyKey = "today" | "yesterday" | "week" | "older";
export const RECENCY_ORDER: readonly RecencyKey[] = ["today", "yesterday", "week", "older"];

export interface ConversationEntry {
  id: string;
  title: string;
  /** Epoch ms of the last message. */
  at: number;
}

export interface ConversationGroup {
  key: RecencyKey;
  items: ConversationEntry[];
}

const DAY = 86_400_000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function recencyOf(at: number, now: number): RecencyKey {
  const today = startOfDay(now);
  if (at >= today) return "today";
  if (at >= today - DAY) return "yesterday";
  if (at >= today - 7 * DAY) return "week";
  return "older";
}

/** Newest first inside each group; empty groups are dropped. */
export function groupConversations(entries: readonly ConversationEntry[], now: number): ConversationGroup[] {
  const buckets: Record<RecencyKey, ConversationEntry[]> = { today: [], yesterday: [], week: [], older: [] };
  for (const entry of entries) buckets[recencyOf(entry.at, now)].push(entry);
  return RECENCY_ORDER.filter((key) => buckets[key].length > 0).map((key) => ({
    key,
    items: buckets[key].sort((a, b) => b.at - a.at),
  }));
}

export function filterConversations(entries: readonly ConversationEntry[], query: string): ConversationEntry[] {
  const q = query.trim().toLocaleLowerCase();
  return q ? entries.filter((entry) => entry.title.toLocaleLowerCase().includes(q)) : [...entries];
}

/** The persisted Valar thread as at most one entry; empty thread → none. */
export function valarThreadEntry(
  messages: readonly { role: string; text: string; at: number }[],
  fallbackTitle: string,
): ConversationEntry[] {
  if (messages.length === 0) return [];
  const first = messages.find((m) => m.role === "user") ?? messages[0];
  const title = first.text.trim().replace(/\s+/g, " ").slice(0, 60) || fallbackTitle;
  return [{ id: "valar-thread", title, at: messages[messages.length - 1].at }];
}
