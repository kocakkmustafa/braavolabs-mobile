import { Alert } from "react-native";
import { OfflineBlockedError } from "./api";
import { t } from "./i18n";

/**
 * Runs an AI action that may be blocked by offline mode (E8). Server-orchestrated
 * runs cannot run on-device, so with offline mode ON they throw
 * OfflineBlockedError instead of silently egressing. This helper catches that,
 * asks the user "run in the cloud this time?", and — only on explicit confirm —
 * re-runs the action with `{ forceCloud: true }` (a one-shot, per-call override
 * that does NOT change the persisted offlineMode).
 *
 * `action` receives the opts to forward to the api method, e.g.
 *   withOfflineFallback((opts) => api.triggerRun(token, id, {}, opts))
 *
 * Returns `{ ran: true, result }` when the action ran (online, or in the cloud
 * after confirm), or `{ ran: false }` when the user declined the cloud prompt.
 * Stop and Deny of a computer session and a no to an approval are never blocked, so they never ask here.
 * Any non-offline error is re-thrown so the caller's existing catch handles it.
 */
export async function withOfflineFallback<T>(
  action: (opts?: { forceCloud?: boolean }) => Promise<T>,
): Promise<{ ran: true; result: T } | { ran: false }> {
  try {
    return { ran: true, result: await action() };
  } catch (e) {
    if (!(e instanceof OfflineBlockedError)) throw e;
    const confirmed = await new Promise<boolean>((resolve) => {
      Alert.alert(
        t("offline.cloudRunTitle"),
        t("offline.cloudRunBody"),
        [
          { text: t("common.cancel"), style: "cancel", onPress: () => resolve(false) },
          { text: t("offline.runInCloud"), onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });
    if (!confirmed) return { ran: false };
    return { ran: true, result: await action({ forceCloud: true }) };
  }
}
