import { APPROVAL_PUSH_DETAIL } from "./approvalTarget";
import { externalAutomationEnabled } from "./externalAutomation";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import { listenIOSPairing } from "./iosPairing";
import { listenAndroidPairing } from "./androidPairing";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { api } from "./api";
import { captureException } from "./observability";
import { t } from "./i18n";
import type { Locale } from "./localeRegistry";
import { createPushLocaleSynchronizer } from "./pushLocaleSync";
import { acceptedPushRevision, capturedPushRefreshToken, pushSessionId, retirePushOwner } from "./pushOwnership";

export { bindApprovalTap } from "./approvalTarget";

const pushLocaleSync = createPushLocaleSynchronizer(async (authToken, pushToken, locale) => {
  const result = await api.updatePushLocale(authToken, pushToken, locale);
  return result.success === true;
});
export function queuePushLocaleSync(request: {
  locale: Locale; pushToken: string; getAuthToken: () => string | null; shouldContinue: () => boolean;
}): Promise<boolean> { return pushLocaleSync.enqueue(request); }
// New settings controls stay off until device review.
export const NOTIFICATION_TOOLS = process.env.EXPO_PUBLIC_NOTIFICATION_TOOLS === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
export const hasPushSessionAuthority = (authToken: string): boolean => pushSessionId(authToken) !== null;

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
  handleNotification: async notification => notification?.request.content.data?.kind === "pairing-challenge" ? {
    shouldShowAlert: false, shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false,
  } : ({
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
      lightColor: "#E8E7E4",
    });
    await Notifications.setNotificationChannelAsync("risks", {
      ...labels.risks,
      importance: Notifications.AndroidImportance.HIGH,
      sound: "default",
      lightColor: "#E8958C",
    });
    await Notifications.setNotificationChannelAsync("default", {
      ...labels.default,
      importance: Notifications.AndroidImportance.DEFAULT,
      lightColor: "#C1BFBB",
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

type PushRegistrationOptions = {
  allowRequest?: boolean;
  /** Rechecked before each new permission/token dispatch; already-started native calls cannot be cancelled. */
  shouldContinue?: () => boolean;
};

/**
 * Request OS permission and resolve to an Expo push token. Returns
 * `null` when permission is denied or the device is a simulator —
 * callers should treat that as a soft failure (no push, but the rest
 * of the app still works fine).
 */
export async function registerForPushNotifications(
  { allowRequest = true, shouldContinue = () => true }: PushRegistrationOptions = {},
): Promise<string | null> {
  if (!shouldContinue() || !Device.isDevice) {
    // Simulators / emulators don't get real push tokens.
    return null;
  }

  // The first-login prompt needs Android channels. A foreground check must
  // neither prompt nor resubmit channel defaults over the user's preferences.
  if (allowRequest) await ensureAndroidChannels();

  if (!shouldContinue()) return null;
  const { status: existing } = await Notifications.getPermissionsAsync();
  if (!shouldContinue()) return null;
  let status = existing;

  if (existing !== "granted" && allowRequest) {
    const req = await Notifications.requestPermissionsAsync();
    status = req.status;
  }

  if (status !== "granted" || !shouldContinue()) return null;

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

export const pairingPush: import("./pushChallenge").PushChallenge = {
  revision: token => cachedPushToken ? acceptedPushRevision(token, cachedPushToken) : null,
  listen(receive) {
    if (Platform.OS === "ios") return listenIOSPairing(receive);
    return listenAndroidPairing(receive);
  },
};
let inFlightPushToken: Promise<string | null> | null = null;
let inFlightAllowsRequest = true;
let inFlightShouldContinue: (() => boolean) | null = null;

/**
 * Resolve one push token per in-flight registration attempt. Logout may await
 * this promise, but deliberately never starts it: signing out must not trigger
 * a permission prompt or acquire a fresh Expo token.
 */
export function resolvePushTokenForSession(
  options: PushRegistrationOptions = {},
): Promise<string | null> {
  const { allowRequest = true, shouldContinue } = options;
  if (shouldContinue && !shouldContinue()) return Promise.resolve(null);

  if (inFlightPushToken) {
    const pending = inFlightPushToken;
    const previousAllowsRequest = inFlightAllowsRequest;
    const previousShouldContinue = inFlightShouldContinue;
    // Preserve the shared promise for legacy callers without an owner guard.
    if (!shouldContinue && !previousShouldContinue && !(allowRequest && !previousAllowsRequest)) return pending;
    return pending.then(token => {
      if (shouldContinue && !shouldContinue()) return null;
      if (token) return token;
      // A readonly attempt, or a cancelled starter, must not consume a live
      // login's opportunity to register. Only the still-current caller retries.
      if ((allowRequest && !previousAllowsRequest) || (previousShouldContinue && !previousShouldContinue())) {
        return resolvePushTokenForSession(options);
      }
      return null;
    }, error => {
      if (shouldContinue && !shouldContinue()) return null;
      // A retired starter's native failure must not retire a live joiner too.
      if (previousShouldContinue && !previousShouldContinue()) return resolvePushTokenForSession(options);
      throw error;
    });
  }

  inFlightAllowsRequest = allowRequest;
  inFlightShouldContinue = shouldContinue ?? null;
  const pending = registerForPushNotifications({ allowRequest, shouldContinue })
    .then((pushToken) => {
      if (pushToken) {
        cachedPushToken = pushToken;
        cachedPushTokenVersion += 1;
      }
      return pushToken;
    })
    .finally(() => {
      if (inFlightPushToken === pending) {
        inFlightPushToken = null;
        inFlightAllowsRequest = true;
        inFlightShouldContinue = null;
      }
    });
  inFlightPushToken = pending;
  return inFlightPushToken;
}

/**
 * POST the token to the Braavolabs API so the backend can fan out
 * push notifications when approvals / risk events fire. The endpoint
 * is bound to a signed login session and a durably reserved revision.
 */
export async function syncPushToken(authToken: string, pushToken: string): Promise<boolean> {
  // Cache in process memory only. This lets logout revoke the exact device
  // token without retaining an old JWT or push token on disk.
  cachedPushToken = pushToken;
  cachedPushTokenVersion += 1;
  try {
    const result = await api.registerPushToken(authToken, {
        token: pushToken,
        platform: Platform.OS,
        // The user-set device name ("<Name>'s iPhone") is personal data the
        // server never reads; keep it on the device (store privacy forms).
        deviceName: null,
        osVersion: Device.osVersion ?? null,
    });
    return result.success === true;
  } catch (err) {
    // Endpoint may not be deployed yet — fail open so the app still
    // boots. BUT surface the failure to Sentry so operators see the
    // gap: silently swallowing it earlier meant a user looking at the
    // dashboard saw "push enabled" while the server actually had no
    // way to reach them, and we'd never know until they complained.
    captureException(err, { source: "syncPushToken", platform: Platform.OS });
    return false;
  }
}

export type PushTokenRevocationResult =
  | { status: "not_registered"; attempts: 0 }
  | { status: "revoked"; attempts: number }
  | { status: "retry_exhausted"; attempts: number };

type PushTokenRevocationOptions = {
  maxAttempts?: number;
  retryDelay?: (attempt: number) => Promise<void>;
  refreshToken?: string;
  revokeSession?: (authToken: string, refreshToken?: string) => Promise<{ success: boolean }>;
};

const defaultRetryDelay = (attempt: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, 250 * 2 ** (attempt - 1)));

/**
 * Retire the signed push session immediately, even before Expo resolves a token.
 * Captured credentials and retries stay in this process, outside current auth.
 */
export async function revokePushTokenForLogout(
  authToken: string,
  options: PushTokenRevocationOptions = {},
): Promise<PushTokenRevocationResult> {
  const refreshToken = options.refreshToken ?? capturedPushRefreshToken(authToken);
  retirePushOwner(authToken);

  const tokenVersion = cachedPushTokenVersion;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const retryDelay = options.retryDelay ?? defaultRetryDelay;
  const revokeSession = options.revokeSession ?? api.revokePushSession;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await revokeSession(authToken, refreshToken);
      if (response.success !== true) throw new Error("push-session-revocation-failed");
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

/** EK1-06: what must reach the server before this login ends there. Set only while the phone proof is on. */
let beforeLogout: ((authToken: string) => Promise<unknown>) | null = null;
export function setBeforeLogout(work: typeof beforeLogout) { beforeLogout = work; }

/**
 * Complete remote cleanup in strict order: session DELETE retries, then exactly
 * one /auth/logout attempt. The caller intentionally does not await this so
 * local auth clearing and routing remain immediate even when offline.
 */
export async function revokePushTokenThenLogout(
  authToken: string,
  options: PushTokenRevocationOptions = {},
): Promise<PushTokenRevocationResult> {
  const refreshToken = options.refreshToken ?? capturedPushRefreshToken(authToken);
  const before = beforeLogout?.(authToken).catch(() => {});
  let result: PushTokenRevocationResult;
  try {
    result = await revokePushTokenForLogout(authToken, { ...options, refreshToken });
  } catch (error) {
    captureException(error, { source: "revokePushTokenThenLogout.cleanup" });
    result = { status: "retry_exhausted", attempts: options.maxAttempts ?? 3 };
  }

  if (before) await before;
  try {
    await api.logout(authToken, refreshToken);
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
  inFlightAllowsRequest = true;
  inFlightShouldContinue = null;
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
    case "approval": {
      const id = safeId(data.id);
      return APPROVAL_PUSH_DETAIL && data.v === 1 && id ? `/approval/${id}` : "/(tabs)/approvals";
    }
    case "risk":
      // MOB-14: a connected automation went silent; the list shows which one.
      return data.stopType === "automation_silent" && externalAutomationEnabled() ? "/settings/automations" : "/risks";
    case "draft":
      return "/drafts";
    case "run": {
      const id = safeId(data.id);
      return id ? `/runs/${id}` : "/(tabs)/workflows";
    }
    case "company": {
      const id = safeId(data.id);
      // SOH-09 d: a push that also names a pipeline (the digest skip notice) lands on that pipeline.
      const pipelineId = safeId(data.pipelineId);
      if (id && pipelineId) return `/workflows/${pipelineId}`;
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


// RootStack remounts for every owner. The native last response belongs to
// one app launch, not to each stack. Never retain credentials or payloads.
export const launchTap: { generation?: number; handled: boolean } = { handled: false };
