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
  fetcher: () => void | Promise<unknown>,
  { intervalMs = 15000, enabled = true }: Options = {},
) {
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const tick = useCallback(async () => {
    try {
      await fetcherRef.current();
      setLastUpdated(new Date());
    } catch {
      // Caller decides what to do with errors via its own try/catch
      // inside fetcher; we just stop poking on failure.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;

      let cancelled = false;
      let timer: ReturnType<typeof setInterval> | null = null;

      const start = () => {
        if (timer) return;
        tick();
        timer = setInterval(() => {
          if (!cancelled) tick();
        }, intervalMs);
      };
      const stop = () => {
        if (!timer) return;
        clearInterval(timer);
        timer = null;
      };

      // Initial fetch + start polling on focus.
      start();

      // Stop on background, resume on foreground.
      const onAppStateChange = (state: AppStateStatus) => {
        if (state === "active") start();
        else stop();
      };
      const sub = AppState.addEventListener("change", onAppStateChange);

      return () => {
        cancelled = true;
        stop();
        sub.remove();
      };
    }, [enabled, intervalMs, tick]),
  );

  return { lastUpdated, refresh: tick };
}
