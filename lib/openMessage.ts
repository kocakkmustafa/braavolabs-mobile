import AsyncStorage from "@react-native-async-storage/async-storage";
import { RELAY_RECEIPTS, watchOpenSteers } from "./companion";

/**
 * A message to a computer waits for its answer and the app is killed: at the next start one sentence says so. Only THAT one
 * is open is stored, never its words, its session or whose it is. It goes with the end of the session, like everything a
 * person typed (lib/endedSession.ts). With EXPO_PUBLIC_RELAY_RECEIPTS off nothing is stored and nothing is read.
 */
const KEY = "braavolabs.openMessage.v1";
type Source = "steer" | "thread";
type Storage = Pick<typeof AsyncStorage, "getItem" | "setItem" | "removeItem">;

export function createOpenMessage(storage: Storage, enabled: boolean) {
  const open = new Set<Source>();
  let stored: boolean | null = null; // null: not read yet
  let before = false; // left open by the last start, not said yet
  // One at a time and in order; the first thing is always to read what the last start left.
  let queue: Promise<void> = Promise.resolve();
  const next = (work: () => Promise<void>) => (queue = queue.then(work).catch(() => {}));
  const read = async () => {
    if (stored !== null) return;
    stored = false;
    stored = before = (await storage.getItem(KEY)) === "1";
  };
  const write = () => next(async () => {
    await read();
    const wanted = before || open.size > 0;
    if (wanted === stored) return;
    if (wanted) await storage.setItem(KEY, "1");
    else await storage.removeItem(KEY);
    stored = wanted;
  });
  return {
    set(source: Source, on: boolean): void {
      if (!enabled || open.has(source) === on) return;
      if (on) open.add(source);
      else open.delete(source);
      void write();
    },
    /** Whether the last start left a message without an answer. */
    async leftOpen(): Promise<boolean> {
      if (!enabled) return false;
      await next(read);
      return before;
    },
    told(): void {
      if (!enabled) return;
      void next(async () => { await read(); before = false; });
      void write();
    },
    /** The session ended. */
    forget(): void {
      open.clear();
      this.told();
    },
  };
}

export const openMessage = createOpenMessage(AsyncStorage, RELAY_RECEIPTS);
if (RELAY_RECEIPTS) watchOpenSteers(on => openMessage.set("steer", on));
