import { SILENT_RESTORE_ENABLED } from "./iapConfig";
import { recheckOwnedApplePurchases, takeUpOpenPurchase } from "./iap";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";

let attemptedGeneration: number | undefined;
let takenUpGeneration: number | undefined;

/** Once per launch or login: a purchase begun here whose payment came later, or whose app was closed after paying. */
export async function takeUpPurchaseAtStartup(platform: string): Promise<void> {
  const { token, userId, tenantId, generation } = getAuthSessionSnapshot();
  if (!token || !userId || !tenantId || generation === takenUpGeneration) return;
  takenUpGeneration = generation;
  await takeUpPurchase(platform);
}

let takingUp: { generation: number; done: Promise<boolean> } | null = null;

/**
 * The same whenever the app comes back: a payment is often approved while it only sleeps. The app and the Plans screen
 * both ask, so one look answers both. True = the plan may be another one now. `ms`: how long the caller waits for it; the
 * look itself goes on.
 */
export function takeUpPurchase(platform: string, ms?: number): Promise<boolean> {
  const look = lookOnce(platform);
  if (ms === undefined) return look;
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([look, new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), ms); })]).finally(() => clearTimeout(timer));
}

function lookOnce(platform: string): Promise<boolean> {
  const { generation } = getAuthSessionSnapshot();
  if (takingUp?.generation === generation) return takingUp.done;
  const mine = { generation, done: lookForPurchase(platform).finally(() => { if (takingUp === mine) takingUp = null; }) };
  takingUp = mine;
  return mine.done;
}

async function lookForPurchase(platform: string): Promise<boolean> {
  if ((platform !== "ios" && platform !== "android") || process.env.EXPO_PUBLIC_MOCK === "1") return false;
  const session = getAuthSessionSnapshot();
  const { token, userId, tenantId } = session;
  if (!token || !userId || !tenantId) return false;
  const currentToken = () => {
    const state = useAppStore.getState();
    return state.hydrated && !state.offlineMode && isAuthSessionCurrent(session) ? state.token : null;
  };
  // Store and transport errors can include identifiers. The next look asks again, and Restore stays.
  return takeUpOpenPurchase(platform, { tenantId, userId }, currentToken).catch(() => false);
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
