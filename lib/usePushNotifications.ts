import { useEffect, useRef } from "react";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useAppStore } from "./store";
import { useLocale } from "./i18n";
import {
  resolvePushTokenForSession,
  resolveNotificationRoute,
  syncPushToken,
  refreshAndroidChannelLabels,
} from "./notifications";

/**
 * Wires up the full push lifecycle:
 *
 *   1. Wait for an authed token (no point asking for permission while
 *      the user is on the login screen).
 *   2. Ask the OS for permission, get an Expo push token.
 *   3. POST that token to /devices/push-token so the backend can
 *      target this device.
 *   4. Listen for taps on incoming notifications and deep-link into
 *      the relevant screen (approvals / risks / runs) — but only when
 *      the user is signed in. Without the auth gate, a push payload
 *      could drop an unauthenticated user onto an authenticated screen
 *      and reveal whatever the store still has cached from a previous
 *      session.
 *
 * Mount once in the root layout — calling this hook twice would cause
 * the listeners to fire twice.
 */
export function usePushNotifications() {
  const router = useRouter();
  const authToken = useAppStore((s) => s.token);
  const registered = useRef(false);
  const locale = useLocale();

  // Locale changes update existing OS labels only; never re-register a token
  // or ask for notification permission. This also catches stored-locale boot.
  useEffect(() => {
    refreshAndroidChannelLabels().catch(() => {});
  }, [locale]);

  // Register & sync on first authed render. Reset on sign-out so the
  // next sign-in re-syncs (otherwise device A keeps pushing to user A's
  // backend record after user B logs in on the same hardware).
  useEffect(() => {
    if (!authToken) {
      registered.current = false;
      return;
    }
    if (registered.current) return;
    registered.current = true;
    let cancelled = false;
    (async () => {
      const pushToken = await resolvePushTokenForSession();
      if (
        pushToken &&
        !cancelled &&
        useAppStore.getState().token === authToken
      ) {
        await syncPushToken(authToken, pushToken);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authToken]);

  // Tap handler — fires whether the app was foregrounded, backgrounded,
  // or cold-started by the notification. The auth gate is read from the
  // store at tap time (NOT closure-captured), so the latest session
  // state always wins even if the user signed out a moment ago.
  useEffect(() => {
    function navigateIfAuthed(data: Record<string, unknown> | undefined) {
      // Read live state — closure-captured authToken would let a stale
      // value sneak through right after sign-out.
      if (!useAppStore.getState().token) return;
      const route = resolveNotificationRoute(data);
      if (route) {
        // Inside the v2 shell, (tabs) routes live in a Slot = a STACK, so a
        // push stacks identical copies (three approval taps → three back
        // presses on the same screen). Shell routes replace; detail routes
        // (runs/…, drafts/…) still push so their back arrow returns here.
        if (route.startsWith("/(tabs)")) router.replace(route as never);
        else router.push(route as never);
      }
    }

    const sub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const data = response.notification.request.content.data as
          | Record<string, unknown>
          | undefined;
        navigateIfAuthed(data);
      },
    );

    // Handle the case where the app cold-starts from a tap — the
    // listener above doesn't fire for the initial response, we need
    // getLastNotificationResponseAsync.
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (!response) return;
        const data = response.notification.request.content.data as
          | Record<string, unknown>
          | undefined;
        navigateIfAuthed(data);
      })
      .catch(() => {
        /* Soft-fail — a missing cold-start response is the common case. */
      });

    return () => sub.remove();
  }, [router]);
}
