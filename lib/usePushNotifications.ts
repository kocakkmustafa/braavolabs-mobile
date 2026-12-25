import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";
import { useLocale } from "./i18n";
import { answerFromNotification, isSessionReply, prepareSessionReply } from "./sessionReply";
import {
  resolvePushTokenForSession,
  resolveNotificationRoute,
  bindApprovalTap,
  launchTap,
  syncPushToken,
  refreshAndroidChannelLabels,
  queuePushLocaleSync,
  hasPushSessionAuthority,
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
  const generation = useAppStore((s) => s.sessionGeneration);
  const userId = useAppStore((s) => s.user?.id ?? null);
  const tenantId = useAppStore((s) => s.tenantId);
  const registered = useRef<ReturnType<typeof getAuthSessionSnapshot> | null>(null);
  const locale = useLocale();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const registeredPushToken = useRef<string | null>(null);
  const syncLocale = () => {
    const owner = registered.current;
    const pushToken = registeredPushToken.current;
    if (!owner || !pushToken || !isAuthSessionCurrent(owner)) return;
    void queuePushLocaleSync({
      locale: localeRef.current, pushToken,
      getAuthToken: () => useAppStore.getState().token,
      shouldContinue: () => isAuthSessionCurrent(owner),
    });
  };

  // Existing OS labels and registered-device metadata only: no permission
  // prompt and no new push token acquisition on a language change.
  useEffect(() => {
    refreshAndroidChannelLabels().catch(() => {});
    prepareSessionReply(locale).catch(() => {});
    syncLocale();
  }, [locale]);

  // A registration belongs to the account/session, not its rotating bearer.
  // Foreground retries may use an already granted OS permission, never prompt.
  useEffect(() => {
    if (!authToken || !hasPushSessionAuthority(authToken)) {
      registered.current = null;
      registeredPushToken.current = null;
      return;
    }
    const owner = getAuthSessionSnapshot();
    let cancelled = false;
    let registering = false;
    const shouldContinue = () => !cancelled && isAuthSessionCurrent(owner);
    const register = async (allowRequest: boolean) => {
      if (!shouldContinue() || registering) return;
      if (registered.current && isAuthSessionCurrent(registered.current)) { syncLocale(); return; }
      registering = true;
      try {
        const pushToken = await resolvePushTokenForSession({ allowRequest, shouldContinue });
        if (!pushToken || !shouldContinue()) return;
        const token = useAppStore.getState().token;
        if (!token) return;
        const synced = await syncPushToken(token, pushToken);
        if (synced && shouldContinue()) {
          registered.current = owner;
          registeredPushToken.current = pushToken;
          syncLocale();
        }
      } catch {
        // Native permission/token failures remain a soft failure and retryable.
      } finally {
        registering = false;
      }
    };
    void register(true);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void register(false);
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [Boolean(authToken), generation, userId, tenantId]);

  // Tap handler — fires whether the app was foregrounded, backgrounded,
  // or cold-started by the notification. The auth gate is read from the
  // store at tap time (NOT closure-captured), so the latest session
  // state always wins even if the user signed out a moment ago.
  useEffect(() => {
    let active = true;
    const owner = getAuthSessionSnapshot();
    if (owner.generation !== generation) return;
    launchTap.generation ??= generation;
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
        if (route.startsWith("/approval/")) {
          const tap = bindApprovalTap(route.slice("/approval/".length), owner);
          if (tap) router.push(`${route}?tap=${tap}` as never);
          else router.replace("/(tabs)/approvals");
          return;
        }
        if (route.startsWith("/(tabs)")) router.replace(route as never);
        else router.push(route as never);
      }
    }

    const sub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        if (!active || !isAuthSessionCurrent(owner)) return;
        launchTap.handled = true;
        // An answer in words opens nothing.
        if (isSessionReply(response)) { void answerFromNotification(response, localeRef.current); return; }
        const data = response.notification.request.content.data as
          | Record<string, unknown>
          | undefined;
        navigateIfAuthed(data);
      },
    );

    // Handle the case where the app cold-starts from a tap — the
    // listener above doesn't fire for the initial response, we need
    // getLastNotificationResponseAsync.
    if (launchTap.generation === generation && !launchTap.handled) void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (!active || launchTap.handled || !isAuthSessionCurrent(owner)) return;
        launchTap.handled = true;
        if (!response) return;
        if (isSessionReply(response)) { void answerFromNotification(response, localeRef.current); return; }
        const data = response.notification.request.content.data as
          | Record<string, unknown>
          | undefined;
        navigateIfAuthed(data);
      })
      .catch(() => {
        /* Soft-fail — a missing cold-start response is the common case. */
      });

    return () => { active = false; sub.remove(); };
  }, [router, generation]);
}
