import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { apiFetch } from "./api";

/**
 * Foreground notification behaviour — show banner + play sound when an
 * alert lands while the app is open. Without this, Expo silently
 * suppresses foreground notifications.
 */
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    // `shouldShowAlert` is the legacy field (pre-SDK 51) that the
    // current type definitions still require. New SDK-52+ fields are
    // `shouldShowBanner` + `shouldShowList`; we set both to be
    // forward-compatible.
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
  } catch {
    // Endpoint may not be deployed yet — fail silently so the app
    // still boots. Once the backend ships the route, syncs succeed.
  }
}

/**
 * Map a notification payload to a deep-link path. The backend should
 * include `data: { kind: "approval" | "risk" | "draft" | ..., id?: string }`
 * when sending pushes — the router turns those into routes.
 */
export function resolveNotificationRoute(
  data: Record<string, unknown> | undefined,
): string | null {
  if (!data) return null;
  const kind = String(data.kind ?? "");
  switch (kind) {
    case "approval":
      return "/(tabs)/approvals";
    case "risk":
      return "/risks";
    case "draft":
      return "/drafts";
    case "run":
      return data.id ? `/workflows/${data.id}` : "/(tabs)/workflows";
    case "company":
      return data.id ? `/companies/${data.id}` : "/(tabs)/companies";
    default:
      return null;
  }
}
