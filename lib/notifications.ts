import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { api, apiFetch } from "./api";
import { captureException } from "./observability";
import { t } from "./i18n";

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
function androidChannelLabels() {
  return {
    approvals: { name: t("notifications.approvals"), description: t("notifications.channelApprovalsDesc") },
    risks: { name: t("notifications.riskShield"), description: t("notifications.channelRisksDesc") },
    default: { name: t("notifications.channelActivity"), description: t("notifications.channelActivityDesc") },
  };
}

// Serialize creation and locale refresh: an older locale's delayed native write
// cannot overwrite a later locale. A failure must not poison the next job.
let channelUpdates: Promise<void> = Promise.resolve();
function queueChannelUpdate(update: () => Promise<void>): Promise<void> {
  const next = channelUpdates.catch(() => {}).then(update);
  channelUpdates = next;
  return next;
}

async function ensureAndroidChannels() {
  if (Platform.OS !== "android") return;
  await queueChannelUpdate(async () => {
    const labels = androidChannelLabels();
    await Notifications.setNotificationChannelAsync("approvals", {
      ...labels.approvals,
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      vibrationPattern: [0, 250, 250, 250],
      lightColor: "#00d1ff",
    });
    await Notifications.setNotificationChannelAsync("risks", {
      ...labels.risks,
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      lightColor: "#f87171",
    });
    await Notifications.setNotificationChannelAsync("default", {
      ...labels.default,
      importance: Notifications.AndroidImportance.DEFAULT,
      lightColor: "#a4e6ff",
    });
  });
}

/** Refresh only existing OS channel metadata. No creation, deletion, permission,
 * push token or network operation. Existing importance is required by Expo's
 * setter; sound/vibration/user settings are deliberately not resubmitted.
 */
export async function refreshAndroidChannelLabels(): Promise<void> {
  if (Platform.OS !== "android") return;
  await queueChannelUpdate(async () => {
    const labels = androidChannelLabels();
    for (const id of ["approvals", "risks", "default"] as const) {
      const existing = await Notifications.getNotificationChannelAsync(id);
      if (!existing) continue;
      await Notifications.setNotificationChannelAsync(id, {
        ...labels[id],
        importance: existing.importance,
      });
    }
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

let cachedPushToken: string | null = null;
let cachedPushTokenVersion = 0;
let inFlightPushToken: Promise<string | null> | null = null;

/**
 * Resolve one push token per in-flight registration attempt. Logout may await
 * this promise, but deliberately never starts it: signing out must not trigger
 * a permission prompt or acquire a fresh Expo token.
 */
export function resolvePushTokenForSession(): Promise<string | null> {
  if (inFlightPushToken) return inFlightPushToken;

  inFlightPushToken = registerForPushNotifications()
    .then((pushToken) => {
      if (pushToken) {
        cachedPushToken = pushToken;
        cachedPushTokenVersion += 1;
      }
      return pushToken;
    })
    .finally(() => {
      inFlightPushToken = null;
    });
  return inFlightPushToken;
}

/**
 * POST the token to the Braavolabs API so the backend can fan out
 * push notifications when approvals / risk events fire. The endpoint
 * is best-effort idempotent — sending the same token twice is fine.
 */
export async function syncPushToken(authToken: string, pushToken: string) {
  // Cache in process memory only. This lets logout revoke the exact device
  // token without retaining an old JWT or push token on disk.
  cachedPushToken = pushToken;
  cachedPushTokenVersion += 1;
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

export type PushTokenRevocationResult =
  | { status: "not_registered"; attempts: 0 }
  | { status: "revoked"; attempts: number }
  | { status: "retry_exhausted"; attempts: number };

type PushTokenRevocationOptions = {
  maxAttempts?: number;
  retryDelay?: (attempt: number) => Promise<void>;
  unregister?: (authToken: string, pushToken: string) => Promise<unknown>;
};

const defaultRetryDelay = (attempt: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));

/**
 * Revoke the token using the old session credential. The credential and retry
 * state are bounded to this process and never persisted. If no cached token or
 * already-running resolver exists, return immediately without touching Expo's
 * permission/token APIs.
 */
export async function revokePushTokenForLogout(
  authToken: string,
  options: PushTokenRevocationOptions = {},
): Promise<PushTokenRevocationResult> {
  const pushToken = cachedPushToken ?? (inFlightPushToken ? await inFlightPushToken : null);
  if (!pushToken) return { status: "not_registered", attempts: 0 };

  const tokenVersion = cachedPushTokenVersion;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const retryDelay = options.retryDelay ?? defaultRetryDelay;
  const unregister = options.unregister ?? api.unregisterPushToken;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await unregister(authToken, pushToken);
      // A new session may have re-synced this same device token while the old
      // cleanup was running. Do not erase that newer process-memory ownership.
      if (cachedPushTokenVersion === tokenVersion) cachedPushToken = null;
      return { status: "revoked", attempts: attempt };
    } catch (error) {
      lastError = error;
      if (attempt < maxAttempts) await retryDelay(attempt);
    }
  }

  captureException(lastError, {
    source: "revokePushTokenForLogout",
    platform: Platform.OS,
    attempts: maxAttempts,
  });
  return { status: "retry_exhausted", attempts: maxAttempts };
}

/**
 * Complete remote cleanup in strict order: token DELETE retries, then exactly
 * one /auth/logout attempt. The caller intentionally does not await this so
 * local auth clearing and routing remain immediate even when offline.
 */
export async function revokePushTokenThenLogout(
  authToken: string,
  options: PushTokenRevocationOptions = {},
): Promise<PushTokenRevocationResult> {
  let result: PushTokenRevocationResult;
  try {
    result = await revokePushTokenForLogout(authToken, options);
  } catch (error) {
    captureException(error, { source: "revokePushTokenThenLogout.cleanup" });
    result = { status: "retry_exhausted", attempts: options.maxAttempts ?? 3 };
  }

  try {
    await api.logout(authToken);
  } catch (error) {
    captureException(error, { source: "revokePushTokenThenLogout.authLogout" });
  }
  return result;
}

/** Test isolation only; production callers must not manually drop retry state. */
export function resetPushTokenLifecycleForTests(): void {
  cachedPushToken = null;
  cachedPushTokenVersion = 0;
  inFlightPushToken = null;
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
      return id ? `/runs/${id}` : "/(tabs)/workflows";
    }
    case "company": {
      const id = safeId(data.id);
      return id ? `/companies/${id}` : "/(tabs)/companies";
    }
    // Daemon chat finding (FK-14) — local notification from FindingBanner.
    case "relay-chat": {
      const id = safeId(data.id);
      return id ? `/companion/chat/${id}` : "/companion";
    }
    default:
      return null;
  }
}

/**
 * Local notification for a daemon chat finding (FK-14). NEVER asks for
 * permission: it only reads the current status and posts when the user has
 * already granted notifications (the push opt-in flow owns the prompt).
 * Returns whether a notification was posted. Uses the existing
 * expo-notifications module — no new native module or permission.
 */
export async function presentFindingNotification(
  title: string,
  body: string,
  sessionId: string,
): Promise<boolean> {
  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== "granted") return false;
    await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { kind: "relay-chat", id: sessionId } },
      trigger: null,
    });
    return true;
  } catch (e) {
    captureException(e, { source: "notifications.presentFindingNotification" });
    return false;
  }
}
