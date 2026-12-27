import { SILENT_RESTORE_ENABLED } from "./iapConfig";
import { recheckOwnedApplePurchases, takeUpOpenPurchase } from "./iap";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";

let attemptedGeneration: number | undefined;
let takenUpGeneration: number | undefined;

/** Once per launch or login: a purchase begun here whose payment came later, or whose app was closed after paying. */
export async function takeUpPurchaseAtStartup(platform: string): Promise<void> {
  if ((platform !== "ios" && platform !== "android") || process.env.EXPO_PUBLIC_MOCK === "1") return;
  const session = getAuthSessionSnapshot();
  const { token, userId, tenantId, generation } = session;
  if (!token || !userId || !tenantId || generation === takenUpGeneration) return;
  takenUpGeneration = generation;
  const currentToken = () => {
    const state = useAppStore.getState();
    return state.hydrated && !state.offlineMode && isAuthSessionCurrent(session) ? state.token : null;
  };
  // Store and transport errors can include identifiers. The next start asks again, and Restore stays.
  await takeUpOpenPurchase(platform, { tenantId, userId }, currentToken).catch(() => undefined);
}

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
