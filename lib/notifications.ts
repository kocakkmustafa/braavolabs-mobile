import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { apiFetch } from "./api";
import { captureException } from "./observability";

/**
 * Foreground notification behaviour — show banner + play sound when an
 * alert lands while the app is open. Without this, Expo silently
 * suppresses foreground notifications.
 *
 * SDK 52+ added the more granular `shouldShowBanner` + `shouldShowList`
 * fields; the legacy `shouldShowAlert` is still in the SDK-52 type
 * definitions (and required at compile time) but is mapped to the new
 * banner field at runtime. We keep both flags in sync so the handler
 * compiles cleanly today and stays valid once Expo drops the legacy
 * flag.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

/**
 * Categorical channels keep approvals (action-required) separate from
 * risk alerts (informational). Android shows the channel name in
 * system settings so users can mute one without the other.
 */
async function ensureAndroidChannels() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync("approvals", {
    name: "Approvals",
    description: "Spend gates that need your decision",
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
    vibrationPattern: [0, 250, 250, 250],
    lightColor: "#00d1ff",
  });
  await Notifications.setNotificationChannelAsync("risks", {
    name: "Risk Shield",
    description: "Cost anomalies, brand violations, runaway loops",
    importance: Notifications.AndroidImportance.HIGH,
    sound: "default",
    lightColor: "#f87171",
  });
  await Notifications.setNotificationChannelAsync("default", {
    name: "Activity",
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: "#a4e6ff",
  });
}

/**
 * Request OS permission and resolve to an Expo push token. Returns
 * `null` when permission is denied or the device is a simulator —
 * callers should treat that as a soft failure (no push, but the rest
 * of the app still works fine).
 */
export async function registerForPushNotifications(): Promise<string | null> {
  if (!Device.isDevice) {
    // Simulators / emulators don't get real push tokens.
    return null;
  }

  await ensureAndroidChannels();

  const { status: existing } = await Notifications.getPermissionsAsync();
  let status = existing;

  if (existing !== "granted") {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }

  if (status !== "granted") return null;

  try {
    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      Constants.easConfig?.projectId;
    const tokenResp = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    return tokenResp.data;
  } catch {
    // Will fail in dev without a configured EAS project; caller treats
    // that as soft-failure too.
    return null;
  }
}

/**
 * POST the token to the Braavolabs API so the backend can fan out
 * push notifications when approvals / risk events fire. The endpoint
 * is best-effort idempotent — sending the same token twice is fine.
 */
export async function syncPushToken(authToken: string, pushToken: string) {
  try {
    await apiFetch<{ success: boolean }>("/devices/push-token", {
      method: "POST",
      body: JSON.stringify({
        token: pushToken,
        platform: Platform.OS,
        deviceName: Device.deviceName ?? null,
        osVersion: Device.osVersion ?? null,
      }),
      token: authToken,
    });
  } catch (err) {
    // Endpoint may not be deployed yet — fail open so the app still
    // boots. BUT surface the failure to Sentry so operators see the
    // gap: silently swallowing it earlier meant a user looking at the
    // dashboard saw "push enabled" while the server actually had no
    // way to reach them, and we'd never know until they complained.
    captureException(err, { source: "syncPushToken", platform: Platform.OS });
  }
}

/**
 * Strict allowlist for `data.id` interpolated into route paths. Push
 * payloads are attacker-controlled — an unvalidated `id` like
 * `"../(auth)/login"` or `"../../settings/delete-account"` would let
 * Expo Router resolve to unintended screens. Limit to URL-safe slug
 * characters and a sensible length cap (server slugs are cuid-style,
 * never longer than ~48 chars).
 */
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

function safeId(value: unknown): string | null {
  return typeof value === "string" && SAFE_ID_PATTERN.test(value) ? value : null;
}

/**
 * Map a notification payload to a deep-link path. The backend should
 * include `data: { kind: "approval" | "risk" | "draft" | ..., id?: string }`
 * when sending pushes — the router turns those into routes.
 *
 * Returns `null` for unknown kinds or malformed IDs; the caller MUST
 * also check the user is authenticated before navigating (see
 * `usePushNotifications.ts`).
 */
export function resolveNotificationRoute(
  data: Record<string, unknown> | undefined,
): string | null {
  if (!data) return null;
  const kind = typeof data.kind === "string" ? data.kind : "";
  switch (kind) {
    case "approval":
      return "/(tabs)/approvals";
    case "risk":
      return "/risks";
    case "draft":
      return "/drafts";
    case "run": {
      const id = safeId(data.id);
      return id ? `/workflows/${id}` : "/(tabs)/workflows";
    }
    case "company": {
      const id = safeId(data.id);
      return id ? `/companies/${id}` : "/(tabs)/companies";
    }
    default:
      return null;
  }
}
