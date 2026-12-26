import { create } from "zustand";
import { ApiError, apiFetch, type HealthData } from "./api";
import { boundPendingCount, listCut } from "./lockPending";
import { getAuthSessionSnapshot } from "./store";

// Build switch. app.config.js reads the same name and adds the native part, so a clean native build is needed.
export const HOME_WIDGET = process.env.EXPO_PUBLIC_HOME_WIDGET === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

export type WidgetBridge = {
  /** Background time for one reading. "" when the system gives none. */
  beginV1(result: (ticket: string) => void): void;
  publishV1(ticket: string, pending: number, result: (ok: boolean) => void): void;
  endV1(ticket: string): void;
  /** Calls back once when a push reaches the app in the background. A new call replaces the last one. */
  waitForWakeV1(result: () => void): void;
  /** The reading had no connection: the number stays with its time, and the widget says so. */
  offlineV1(ticket: string): void;
  /** The language the widget speaks. */
  languageV1(tag: string): void;
  /** Takes the number away, ends every reading and forgets the waiting call. Only the word why stays. */
  clearV1(why: WidgetWhy): void;
};
/** Why there is no number. The texts live in the widget (native/home-widget). */
export type WidgetWhy = "off" | "signedOut" | "noCompany" | "refused" | "old";
type Storage = { getItem(name: string): Promise<string | null>; setItem(name: string, value: string): Promise<void>; removeItem(name: string): Promise<void> };
export type WidgetState = "off" | "pending" | "on" | "failed";

const KEY = "homeWidgetOwner";
const LIMIT = 15_000;

/**
 * MOB-11: the number of waiting approvals on the home screen. Off until this account turns it on, off again and
 * taken away when it signs out or another account signs in. Only the number leaves the app.
 */
export function createHomeWidget({ bridge, storage, owner, away, read, notify }: {
  bridge: WidgetBridge;
  storage: Storage;
  /** The signed-in account, or null. */
  owner: () => string | null;
  /** What the widget says when this moment's account has no number there. */
  away: () => WidgetWhy;
  /** The number; null when it cannot be known now. */
  read: (signal: AbortSignal) => Promise<number | null>;
  notify: (state: WidgetState) => void;
}) {
  let holder: string | null = null;
  // The account of the last start, known also while its choice is still being read.
  let seen: string | null = null;
  // Each change of the choice or the account has its own number: whatever began before it changes nothing.
  let revision = 0;
  let running: AbortController | undefined;
  let again = false;
  // One write to the storage after the other: the last choice is the one that stays.
  let writes: Promise<unknown> = Promise.resolve();
  const write = (work: () => Promise<void>) => {
    const done = writes.then(work);
    writes = done.catch(() => {});
    return done;
  };

  // The number stays: it carries its time and goes away by itself.
  function pause() {
    revision++;
    holder = null;
    again = false;
    running?.abort();
    running = undefined;
  }
  function halt() {
    pause();
    bridge.clearV1(away());
  }
  // A push that reaches the app in the background is only the signal to read again: nothing in it is used.
  function arm() {
    const version = revision;
    bridge.waitForWakeV1(() => { if (holds(version)) void refresh(); });
  }
  function forget() {
    halt();
    // A removal that fails must not turn the widget on again at the next start.
    return write(() => storage.removeItem(KEY).catch(() => storage.setItem(KEY, ""))).catch(() => {});
  }
  const holds = (version: number) => version === revision && holder !== null && holder === owner();

  function refresh(): Promise<boolean> {
    if (holder === null) return Promise.resolve(false);
    if (holder !== owner()) { void forget(); notify("off"); return Promise.resolve(false); }
    arm();
    if (running) { again = true; return Promise.resolve(false); }
    const version = revision;
    const controller = running = new AbortController();
    return new Promise<boolean>(resolve => {
      let ticket = "";
      let over = false;
      const end = (ok: boolean) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        controller.abort();
        if (ticket) bridge.endV1(ticket);
        if (running === controller) running = undefined;
        resolve(ok);
        // A push during a reading: that reading may have missed what the push is about.
        if (again && holds(version)) { again = false; void refresh(); }
      };
      const timer = setTimeout(() => end(false), LIMIT);
      controller.signal.addEventListener("abort", () => end(false));
      try {
        bridge.beginV1(async given => {
          if (over) { if (given) bridge.endV1(given); return; }
          if (!given) return end(false);
          ticket = given;
          try {
            const pending = await read(controller.signal);
            // Not known now: the old number stays, with its time on it, and goes away by itself.
            if (over || !holds(version) || pending === null || !Number.isSafeInteger(pending) || pending < 0) return end(false);
            bridge.publishV1(ticket, pending, ok => end(ok === true));
          } catch (error) {
            if (!over && holds(version) && error instanceof ApiError) {
              // The server refuses this account the number: it does not stay on the home screen either.
              if (error.status === 403) { bridge.clearV1("refused"); arm(); }
              // The sign-in ran out or was ended on another device. Only the app in front can tell which, so the number goes.
              else if (error.status === 401) { bridge.clearV1("old"); arm(); }
              else if (error.status === 0) bridge.offlineV1(ticket);
            }
            end(false);
          }
        });
      } catch { end(false); }
    });
  }

  return {
    /** At the start of the app and after each change of the account. */
    async start() {
      const mine = owner();
      // Nobody or another account: the number goes at once, before anything is read.
      if (!mine || [holder, seen].some(last => last !== null && last !== mine)) halt();
      else pause();
      seen = mine;
      notify("off");
      const version = revision;
      const stored = await write(async () => {}).then(() => storage.getItem(KEY)).catch(() => null);
      if (version !== revision) return;
      if (!mine || stored !== mine) {
        if (stored === null) halt();
        else await forget();
        return;
      }
      holder = mine;
      notify("on");
      void refresh();
    },
    async set(on: boolean) {
      if (!on) { notify("off"); await forget(); return; }
      const mine = owner();
      if (!mine) return;
      halt();
      const version = revision;
      holder = mine;
      notify("pending");
      const shown = await refresh();
      if (!holds(version)) return;
      const kept = shown && await write(() => storage.setItem(KEY, mine)).then(() => true, () => false);
      if (version !== revision) return;
      if (kept) notify("on");
      else { await forget(); notify("failed"); }
    },
    refresh,
    /** At every change of the store, also while no screen is drawn: the number of an account that is gone goes at once. */
    check() {
      if (seen === null || seen === owner()) return;
      seen = null;
      halt();
      notify("off");
    },
    stop: pause,
  };
}

/** The same rule as the lock screen's: never more than the list of waiting approvals can account for. */
export async function readPending(signal: AbortSignal): Promise<number | null> {
  const { token } = getAuthSessionSnapshot();
  if (!token) return null;
  const options = { token, signal, cache: "no-store", redirect: "error", expectedStatus: 200, localInDev: true,
    skipAuthRefresh: true, headers: { "Cache-Control": "no-store" } } as const;
  let cut = false;
  const [metrics, approvals] = await Promise.all([
    apiFetch<HealthData>("/dashboard/health", options),
    apiFetch<unknown[]>("/approvals?status=PENDING", { ...options, onResponseHeaders: headers => { cut = listCut(headers); } }),
  ]);
  return boundPendingCount(metrics.pendingApprovals, approvals, Date.now(), cut);
}

/** What the switch in the settings shows and does. The one instance lives in components/HomeWidget.tsx. */
export const useHomeWidget = create<{ state: WidgetState; set: (on: boolean) => void }>(() => ({ state: "off", set: () => {} }));
