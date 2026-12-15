import { SILENT_RESTORE_ENABLED } from "./iapConfig";
import { recheckOwnedApplePurchases } from "./iap";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";

let attemptedGeneration: number | undefined;

/** One best-effort check per authenticated launch/login. No retry queue. */
export async function silentRestoreAtStartup(platform: string): Promise<void> {
  // The native Expo bridge logs purchase dictionaries in DEBUG builds.
  if (!SILENT_RESTORE_ENABLED || platform !== "ios" || __DEV__ || process.env.EXPO_PUBLIC_MOCK === "1") return;
  // Expo's optional XHR transport ignores redirect: "error".
  if (process.env.EXPO_PUBLIC_USE_RN_FETCH === "1" || process.env.EXPO_PUBLIC_USE_RN_FETCH === "true") return;
  const session = getAuthSessionSnapshot();
  if (!session.token || !session.userId || !session.tenantId || session.generation === attemptedGeneration) return;
  const currentToken = () => {
    const state = useAppStore.getState();
    return state.hydrated && !state.offlineMode && isAuthSessionCurrent(session) ? state.token : null;
  };
  if (!currentToken()) return;
  attemptedGeneration = session.generation;
  const controller = new AbortController();
  const unsubscribe = useAppStore.subscribe(() => {
    if (!currentToken()) controller.abort();
  });
  try {
    await recheckOwnedApplePurchases(currentToken, controller);
    // No local grant. Dashboard polls /users/me and Settings reloads on focus.
  } catch {
    // Store and transport errors can include identifiers. Leave recovery to Plans.
  } finally {
    unsubscribe();
  }
}
