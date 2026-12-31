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
 * The messages are sealed (XChaCha20-Poly1305, bound to their session) with a
 * key that only this device's secure store holds and that goes at sign-out;
 * chat text can exceed SecureStore's small per-item limit, so the sealed text
 * itself is in AsyncStorage. Without the key nothing is written: the messages
 * then live in memory only. Every call swallows storage errors — losing this
 * cache is never worth crashing a screen.
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { getRandomBytes } from "expo-crypto";
import { openMessage } from "./openMessage";
import { fromB64u, toB64u } from "./relay-sealed-core";
import { capSentEntries, parseStoredSentEntries, serializeSentEntries, type LocalChatEntry } from "./relayChat";
import { decodeText, encodeText } from "./sealedCompanion";
import { secureStorage } from "./secureStorage";

const SENT_PREFIX = "braavolabs.relayChat.sent.v2.";
/** The form of an earlier version. Only read, to seal it, and removed. */
const OPEN_PREFIX = "braavolabs.relayChat.sent.v1.";
const SEEN_PREFIX = "braavolabs.relayChat.findingSeq.v1.";
const KEY_NAME = "braavolabs.relayChat.key.v1";
const KEY_BYTES = 32;
const NONCE_BYTES = 24;

// One at a time and in order: a save that began before a sign-out is not written after it, nor with a key that is gone.
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => {});
  return run;
}

let held: Uint8Array | null = null;
/** Throws while the secure store does not answer. */
async function sealingKey(): Promise<Uint8Array> {
  if (held) return held;
  const stored = await secureStorage.getItem(KEY_NAME);
  if (stored && /^[A-Za-z0-9_-]{43}$/.test(stored)) return (held = fromB64u(stored));
  const made = getRandomBytes(KEY_BYTES);
  await secureStorage.setItem(KEY_NAME, toB64u(made));
  return (held = made);
}

async function write(sessionId: string, entries: LocalChatEntry[]): Promise<void> {
  const name = SENT_PREFIX + sessionId;
  const nonce = getRandomBytes(NONCE_BYTES);
  const sealed = xchacha20poly1305(await sealingKey(), nonce, encodeText(name)).encrypt(encodeText(serializeSentEntries(entries)));
  await AsyncStorage.setItem(name, `${toB64u(nonce)}.${toB64u(sealed)}`);
}

/** Changed, moved from another session or sealed with a key that is gone: null. Throws while there is no key to try. */
async function read(sessionId: string): Promise<LocalChatEntry[]> {
  const name = SENT_PREFIX + sessionId;
  const stored = await AsyncStorage.getItem(name);
  if (!stored) return [];
  const key = await sealingKey();
  try {
    const [nonce = "", sealed = "", more] = stored.split(".");
    if (more !== undefined) return [];
    return parseStoredSentEntries(decodeText(xchacha20poly1305(key, fromB64u(nonce), encodeText(name)).decrypt(fromB64u(sealed))));
  } catch {
    return [];
  }
}

/** By id; what is in `newer` wins. */
function merge(older: LocalChatEntry[], newer: LocalChatEntry[]): LocalChatEntry[] {
  const ids = new Set(newer.map((e) => e.id));
  return capSentEntries([...older.filter((e) => !ids.has(e.id)), ...newer].sort((a, b) => a.at - b.at));
}

/** What an earlier version left is sealed and its form removed. Without a key it stays for the next try. */
async function sealOpen(sessionId: string): Promise<void> {
  const open = parseStoredSentEntries(await AsyncStorage.getItem(OPEN_PREFIX + sessionId));
  if (open.length > 0) await write(sessionId, merge(await read(sessionId), open));
  await AsyncStorage.removeItem(OPEN_PREFIX + sessionId);
}

/** At the start of the app: also the sessions nobody opens again. */
export async function sealStoredChats(): Promise<void> {
  try {
    await inOrder(async () => {
      for (const name of await AsyncStorage.getAllKeys()) {
        if (name.startsWith(OPEN_PREFIX)) await sealOpen(name.slice(OPEN_PREFIX.length)).catch(() => {});
      }
    });
  } catch {
    /* best effort */
  }
}

/** `whole`: everything that is stored was read. Otherwise there may be more, and nothing may be written over it. */
async function readStored(sessionId: string): Promise<{ entries: LocalChatEntry[]; whole: boolean }> {
  try {
    return await inOrder(async () => {
      try {
        await sealOpen(sessionId);
      } catch {
        const open = parseStoredSentEntries(await AsyncStorage.getItem(OPEN_PREFIX + sessionId));
        if (open.length > 0) return { entries: open, whole: false };
      }
      return { entries: await read(sessionId), whole: true };
    });
  } catch {
    return { entries: [], whole: false };
  }
}

export async function loadSentEntries(sessionId: string): Promise<LocalChatEntry[]> {
  return (await readStored(sessionId)).entries;
}

export async function saveSentEntries(sessionId: string, entries: LocalChatEntry[]): Promise<void> {
  try {
    await inOrder(async () => {
      if (entries.length === 0) await AsyncStorage.removeItem(SENT_PREFIX + sessionId);
      else await write(sessionId, entries);
      await AsyncStorage.removeItem(OPEN_PREFIX + sessionId);
    });
  } catch {
    /* best effort */
  }
}

export async function clearSessionHistory(sessionId: string): Promise<void> {
  try {
    await inOrder(() => AsyncStorage.multiRemove([SENT_PREFIX, OPEN_PREFIX, SEEN_PREFIX].map((prefix) => prefix + sessionId)));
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
  [...waiting.keys()].filter((id) => !keep.has(id)).forEach(unwait);
  try {
    await inOrder(async () => {
      const keys = await AsyncStorage.getAllKeys();
      const stale = keys.filter((k) => {
        const prefix = [SENT_PREFIX, OPEN_PREFIX, SEEN_PREFIX].find((p) => k.startsWith(p));
        return prefix !== undefined && !keep.has(k.slice(prefix.length));
      });
      if (stale.length > 0) await AsyncStorage.multiRemove(stale);
    });
  } catch {
    /* best effort */
  }
}

/** Sign-out: nothing of this account's daemon chats stays on the device. */
export async function clearAllRelayChatHistory(): Promise<void> {
  await pruneSessionHistory(new Set());
  try {
    await inOrder(async () => {
      held = null;
      await secureStorage.removeItem(KEY_NAME);
    });
  } catch {
    /* best effort */
  }
}

// ─── In-memory mirror shared by the chat and company screens ────────────────
//
// Both screens add the user's own messages to the same session thread (a
// quick action on the Company screen shows up as a sent bubble in the chat).
// The mirror is the single source while the app runs; storage is read once per
// session (hydrateSent). Every write seals the whole list, which a long chat
// feels: a new, removed or failed message is written at once, the other marks of
// a message are gathered for SAVE_GATHER_MS, or until the app leaves the front.

const sentCache = new Map<string, LocalChatEntry[]>();
const hydrated = new Set<string>();
/** Shown, but what is stored could not be read to the end: read again before anything is written. */
const partial = new Set<string>();
/** The newest load of each session. A session forgotten meanwhile has none: what the load brings is not wanted any more. */
const loads = new Map<string, symbol>();
const listeners = new Set<(sessionId: string) => void>();
const SAVE_GATHER_MS = 2_000;
/** Sessions with changed marks that are not written yet. */
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
let appActive = true;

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

/** Load a session's stored messages once, or again after a load that failed.
 *  Entries added before the load finished are kept (merged by id). */
export async function hydrateSent(sessionId: string): Promise<void> {
  if (hydrated.has(sessionId) && !partial.has(sessionId)) return;
  const load = Symbol();
  loads.set(sessionId, load);
  const { entries: stored, whole } = await readStored(sessionId);
  if (loads.get(sessionId) !== load) return;
  loads.delete(sessionId);
  const current = sentCache.get(sessionId) ?? [];
  const merged = merge(stored, current);
  sentCache.set(sessionId, merged);
  hydrated.add(sessionId);
  if (whole) partial.delete(sessionId);
  else partial.add(sessionId);
  emit(sessionId);
  if (whole && current.length > 0) void saveSentEntries(sessionId, merged);
}

function unwait(sessionId: string): void {
  clearTimeout(waiting.get(sessionId));
  waiting.delete(sessionId);
}

function saveNow(sessionId: string): void {
  unwait(sessionId);
  void saveSentEntries(sessionId, getSent(sessionId));
}

/** Another list of messages, or one that failed: what must not be lost if the app ends now. */
function mustNotWait(prev: LocalChatEntry[], next: LocalChatEntry[]): boolean {
  return prev.length !== next.length || next.some((e, i) => e.id !== prev[i]!.id || (e.failed === true && !prev[i]!.failed));
}

/** Away from the front a timer may never fire: write what waits, and everything after it at once. */
export function setSentAppActive(active: boolean): void {
  appActive = active;
  if (!active) [...waiting.keys()].forEach(saveNow);
}

export function updateSent(sessionId: string, update: (prev: LocalChatEntry[]) => LocalChatEntry[]): void {
  const prev = getSent(sessionId);
  const next = capSentEntries(update(prev));
  if (next === prev) {
    if (partial.has(sessionId)) void hydrateSent(sessionId);
    return;
  }
  sentCache.set(sessionId, next);
  emit(sessionId);
  // Before hydration the mirror lacks the stored history — writing now would
  // overwrite it. hydrateSent() writes the merged list instead.
  if (partial.has(sessionId)) void hydrateSent(sessionId);
  else if (!hydrated.has(sessionId)) return;
  else if (!appActive || mustNotWait(prev, next)) saveNow(sessionId);
  else if (!waiting.has(sessionId)) waiting.set(sessionId, setTimeout(() => saveNow(sessionId), SAVE_GATHER_MS));
}

/** The session ended (or is gone): drop its thread from memory and disk. */
export async function forgetSession(sessionId: string): Promise<void> {
  sentCache.delete(sessionId);
  hydrated.delete(sessionId);
  partial.delete(sessionId);
  loads.delete(sessionId);
  emit(sessionId);
  await clearSessionHistory(sessionId);
}

/** Sign-out: memory and disk. */
export async function forgetAllSessions(): Promise<void> {
  const ids = [...sentCache.keys()];
  sentCache.clear();
  hydrated.clear();
  partial.clear();
  loads.clear();
  ids.forEach(emit);
  await clearAllRelayChatHistory();
}
