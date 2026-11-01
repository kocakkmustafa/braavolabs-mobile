import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, AppStateStatus } from "react-native";
import { useFocusEffect } from "expo-router";

interface Options {
  /** Polling interval in ms. Default: 15s — fast enough to feel
   * "live" without hammering the API. */
  intervalMs?: number;
  /** Set to false to turn polling off without unmounting (e.g. while
   * the user has a modal open). Default: true. */
  enabled?: boolean;
}

/**
 * Calls `fetcher` on screen focus and re-calls it every `intervalMs`
 * while the screen is focused AND the app is in the foreground.
 * Stops polling when the screen blurs or the app backgrounds — saves
 * battery and avoids stale renders.
 *
 * Use it in the same place you'd otherwise write a `useEffect` that
 * calls `fetcher` once. The returned `lastUpdated` timestamp powers
 * "last refreshed Xm ago" labels.
 */
export function useFocusPoll(
  fetcher: (signal?: AbortSignal) => void | Promise<unknown>,
  { intervalMs = 15000, enabled = true }: Options = {},
) {
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const inFlight = useRef(false);
  const canPoll = useRef(false);
  const epoch = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const tick = useCallback(async () => {
    if (!canPoll.current || inFlight.current) return;
    inFlight.current = true;
    const revision = epoch.current;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await fetcherRef.current(controller.signal);
      if (revision === epoch.current && !controller.signal.aborted) setLastUpdated(new Date());
    } finally {
      inFlight.current = false;
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, []);

  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    let active = true;
    let foreground = AppState.currentState === "active";
    canPoll.current = foreground;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const schedule = (delay = 0) => {
      if (!active || !foreground || timer !== undefined) return;
      timer = setTimeout(async () => {
        timer = undefined;
        if (!active || !foreground) return;
        try { await tick(); failures = 0; } catch { failures = Math.min(failures + 1, 4); }
        schedule(Math.min(intervalMs * 2 ** failures, 30000));
      }, delay);
    };
    const stop = () => {
      canPoll.current = false;
      epoch.current++;
      abortRef.current?.abort();
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    schedule();
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
      foreground = state === "active";
      if (foreground) { canPoll.current = true; schedule(); } else stop();
    });
    return () => { active = false; stop(); sub.remove(); };
  }, [enabled, intervalMs, tick]));

  const refresh = useCallback(async () => { try { await tick(); } catch { /* screen owns error copy */ } }, [tick]);
  return { lastUpdated, refresh };
}
