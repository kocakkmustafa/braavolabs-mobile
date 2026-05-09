import { useEffect, useRef } from "react";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useAppStore } from "./store";
import {
  registerForPushNotifications,
  resolveNotificationRoute,
  syncPushToken,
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
 *      the relevant screen (approvals / risks / runs).
 *
 * Mount once in the root layout — calling this hook twice would cause
 * the listeners to fire twice.
 */
export function usePushNotifications() {
  const router = useRouter();
  const authToken = useAppStore((s) => s.token);
  const registered = useRef(false);

  // Register & sync on first authed render.
  useEffect(() => {
    if (!authToken || registered.current) return;
    registered.current = true;
    (async () => {
      const pushToken = await registerForPushNotifications();
      if (pushToken) {
        await syncPushToken(authToken, pushToken);
      }
    })();
  }, [authToken]);

  // Tap handler — fires whether the app was foregrounded, backgrounded,
  // or cold-started by the notification.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        const data = response.notification.request.content.data as
          | Record<string, unknown>
          | undefined;
        const route = resolveNotificationRoute(data);
        if (route) router.push(route as never);
      },
    );

    // Handle the case where the app cold-starts from a tap — the
    // listener above doesn't fire for the initial response, we need
    // getLastNotificationResponseAsync.
    Notifications.getLastNotificationResponseAsync().then((response) => {
      if (!response) return;
      const data = response.notification.request.content.data as
        | Record<string, unknown>
        | undefined;
      const route = resolveNotificationRoute(data);
      if (route) router.push(route as never);
    });

    return () => sub.remove();
  }, [router]);
}
