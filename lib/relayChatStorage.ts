/**
 * Device storage for daemon chat (plan 1.4) — thin AsyncStorage wrapper.
 *
 * - The phone's own sent messages, per relay session, capped at
 *   MAX_STORED_SENT (the relay never echoes user turns back, so without this
 *   a restart loses the user's side of the thread). Cleared when the session
 *   ends and on sign-out.
 * - The last finding (audit) seq already surfaced per session, so the finding
 *   banner never repeats an old finding after a restart.
 *
 * AsyncStorage (not the secure store): it is already a dependency (lib/i18n.ts
 * keeps the locale there), and chat text can exceed SecureStore's small
 * per-item limit. Every call swallows storage errors — losing this cache is
 * never worth crashing a screen.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { openMessage } from "./openMessage";
import { capSentEntries, parseStoredSentEntries, serializeSentEntries, type LocalChatEntry } from "./relayChat";

const SENT_PREFIX = "braavolabs.relayChat.sent.v1.";
const SEEN_PREFIX = "braavolabs.relayChat.findingSeq.v1.";

export async function loadSentEntries(sessionId: string): Promise<LocalChatEntry[]> {
  try {
    return parseStoredSentEntries(await AsyncStorage.getItem(SENT_PREFIX + sessionId));
  } catch {
    return [];
  }
}

export async function saveSentEntries(sessionId: string, entries: LocalChatEntry[]): Promise<void> {
  try {
    if (entries.length === 0) await AsyncStorage.removeItem(SENT_PREFIX + sessionId);
    else await AsyncStorage.setItem(SENT_PREFIX + sessionId, serializeSentEntries(entries));
  } catch {
    /* best effort */
  }
}

export async function clearSessionHistory(sessionId: string): Promise<void> {
  try {
    await AsyncStorage.multiRemove([SENT_PREFIX + sessionId, SEEN_PREFIX + sessionId]);
  } catch {
    /* best effort */
  }
}

export async function loadSeenFindingSeq(sessionId: string): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(SEEN_PREFIX + sessionId);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export async function saveSeenFindingSeq(sessionId: string, seq: number): Promise<void> {
  try {
    await AsyncStorage.setItem(SEEN_PREFIX + sessionId, String(seq));
  } catch {
    /* best effort */
  }
}

/** Remove every stored session whose id is not in `keep` (ended or gone). */
export async function pruneSessionHistory(keep: ReadonlySet<string>): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const stale = keys.filter((k) => {
      const prefix = k.startsWith(SENT_PREFIX) ? SENT_PREFIX : k.startsWith(SEEN_PREFIX) ? SEEN_PREFIX : null;
      return prefix !== null && !keep.has(k.slice(prefix.length));
    });
    if (stale.length > 0) await AsyncStorage.multiRemove(stale);
  } catch {
    /* best effort */
  }
}

/** Sign-out: nothing of this account's daemon chats stays on the device. */
export async function clearAllRelayChatHistory(): Promise<void> {
  await pruneSessionHistory(new Set());
}

// ─── In-memory mirror shared by the chat and company screens ────────────────
//
// Both screens add the user's own messages to the same session thread (a
// quick action on the Company screen shows up as a sent bubble in the chat).
// The mirror is the single source while the app runs; storage is written
// through on every change and read once per session (hydrateSent).

const sentCache = new Map<string, LocalChatEntry[]>();
const hydrated = new Set<string>();
const listeners = new Set<(sessionId: string) => void>();

export function getSent(sessionId: string): LocalChatEntry[] {
  return sentCache.get(sessionId) ?? [];
}

export function isSentHydrated(sessionId: string): boolean {
  return hydrated.has(sessionId);
}

export function subscribeSent(listener: (sessionId: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(sessionId: string) {
  // A message whose request has not settled. With receipts only (RELAY_RECEIPTS); without them nothing is marked `sending`.
  openMessage.set("thread", [...sentCache.values()].some(entries => entries.some(e => e.sending)));
  for (const l of listeners) l(sessionId);
}

/** Load a session's stored messages once. Entries added before the load
 *  finished are kept (merged by id). */
export async function hydrateSent(sessionId: string): Promise<void> {
  if (hydrated.has(sessionId)) return;
  const stored = await loadSentEntries(sessionId);
  const current = sentCache.get(sessionId) ?? [];
  const ids = new Set(current.map((e) => e.id));
  const merged = capSentEntries([...stored.filter((e) => !ids.has(e.id)), ...current].sort((a, b) => a.at - b.at));
  sentCache.set(sessionId, merged);
  hydrated.add(sessionId);
  emit(sessionId);
  if (current.length > 0) void saveSentEntries(sessionId, merged);
}

export function updateSent(sessionId: string, update: (prev: LocalChatEntry[]) => LocalChatEntry[]): void {
  const next = capSentEntries(update(getSent(sessionId)));
  sentCache.set(sessionId, next);
  emit(sessionId);
  // Before hydration the mirror lacks the stored history — writing now would
  // overwrite it. hydrateSent() writes the merged list instead.
  if (hydrated.has(sessionId)) void saveSentEntries(sessionId, next);
}

/** The session ended (or is gone): drop its thread from memory and disk. */
export async function forgetSession(sessionId: string): Promise<void> {
  sentCache.delete(sessionId);
  hydrated.delete(sessionId);
  emit(sessionId);
  await clearSessionHistory(sessionId);
}

/** Sign-out: memory and disk. */
export async function forgetAllSessions(): Promise<void> {
  const ids = [...sentCache.keys()];
  sentCache.clear();
  hydrated.clear();
  ids.forEach(emit);
  await clearAllRelayChatHistory();
}
