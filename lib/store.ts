import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { secureStorage } from "./secureStorage";
import { api, setApiRefreshHook, setOfflineModeAccessor } from "./api";
import type { ChatMessage } from "./chat";

/**
 * Cap on the mobile Ask thread kept in the (encrypted, but still
 * size-conscious) secure store — a long-running thread must not bloat it
 * unboundedly. Applied inside setChatMessages(), not at call sites.
 */
const MAX_PERSISTED_CHAT_MESSAGES = 40;

interface AppState {
  token: string | null;
  refreshToken: string | null;
  tenantId: string | null;
  user: { id: string; email: string; name: string | null } | null;
  hydrated: boolean;
  /**
   * Offline / on-device mode. When true, apiFetch (via lib/offlineRouting)
   * BLOCKS server-orchestrated runs and routes single-shot AI helpers to the
   * on-device model (Gemma via the lib/onDeviceLLM seam) when a native backend
   * is available — otherwise it surfaces an honest "still routing via cloud"
   * state rather than a SILENT cloud egress. A cost + privacy switch. It's a
   * device preference, not session state, so clearAuth() leaves it untouched
   * on logout.
   */
  offlineMode: boolean;
  /**
   * Mobile Ask (chat) thread — persisted so leaving Chat via the drawer (the
   * only way to reach another drawer destination now that DrawerHost covers
   * it too) doesn't destroy a thread the user paid for. UNLIKE offlineMode,
   * this is per-ACCOUNT, not a device preference: clearAuth() clears it, so
   * the next sign-in on this device never sees a previous account's
   * conversation. setChatMessages() caps what actually reaches the secure
   * store (MAX_PERSISTED_CHAT_MESSAGES) so a long thread can't bloat it.
   */
  chatMessages: ChatMessage[];
  /**
   * Companion (v2 drawer IA) device preferences — like offlineMode these are
   * DEVICE settings, not session state: clearAuth() leaves them untouched.
   * approvalsOnPhone=false turns the phone into a watch-only companion (the
   * Allow/Deny buttons hide; the desktop native gate still works as always).
   * reduceMotionPref ORs with the OS Reduce Motion setting — the app can
   * force motion OFF, never force it back on over an OS accessibility choice.
   */
  approvalsOnPhone: boolean;
  reduceMotionPref: boolean;
  /**
   * Apple 5.1.2(i) — server-side AI data-sharing consent timestamp,
   * cached from /users/me. A non-null timestamp means consent is
   * granted; null means "not granted / not yet confirmed this session".
   * Run-triggering surfaces gate on `=== null`, so the fail-safe default
   * is null (gate until /users/me confirms a real timestamp) — never
   * `undefined`, which would slip past the `=== null` gate during the
   * pre-fetch window and let a run start without confirmed consent.
   */
  aiConsentAt: string | null;
  consentSheetVisible: boolean;
  setAiConsentAt: (v: string | null) => void;
  setConsentSheetVisible: (v: boolean) => void;
  setAuth: (
    token: string,
    tenantId: string,
    user: AppState["user"],
    refreshToken?: string,
  ) => void;
  clearAuth: () => void;
  setUser: (user: AppState["user"]) => void;
  setOfflineMode: (offlineMode: boolean) => void;
  setApprovalsOnPhone: (v: boolean) => void;
  setReduceMotionPref: (v: boolean) => void;
  setChatMessages: (messages: ChatMessage[]) => void;
  clearChatMessages: () => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      token: null,
      refreshToken: null,
      tenantId: null,
      user: null,
      hydrated: false,
      offlineMode: false,
      chatMessages: [],
      approvalsOnPhone: true,
      reduceMotionPref: false,
      aiConsentAt: null,
      consentSheetVisible: false,
      setAiConsentAt: (v) => set({ aiConsentAt: v }),
      setConsentSheetVisible: (v) => set({ consentSheetVisible: v }),
      setAuth: (token, tenantId, user, refreshToken) =>
        set({ token, tenantId, user, refreshToken: refreshToken ?? null }),
      // Reset aiConsentAt on sign-out: it is persisted, so without this a
      // previous account's consent timestamp could rehydrate and pass the
      // run-trigger gate for the NEXT user before /users/me corrects it.
      // chatMessages is reset for the same reason — it's per-account (see
      // the field doc comment above), unlike offlineMode/approvalsOnPhone/
      // reduceMotionPref, which are device prefs clearAuth leaves alone.
      clearAuth: () =>
        set({
          token: null,
          tenantId: null,
          refreshToken: null,
          user: null,
          aiConsentAt: null,
          chatMessages: [],
        }),
      setUser: (user) => set({ user }),
      setOfflineMode: (offlineMode) => set({ offlineMode }),
      setApprovalsOnPhone: (v) => set({ approvalsOnPhone: v }),
      setReduceMotionPref: (v) => set({ reduceMotionPref: v }),
      // Capped here (not at call sites) so every caller automatically stays
      // within MAX_PERSISTED_CHAT_MESSAGES regardless of how large an array
      // it passes in.
      setChatMessages: (messages) =>
        set({ chatMessages: messages.slice(-MAX_PERSISTED_CHAT_MESSAGES) }),
      clearChatMessages: () => set({ chatMessages: [] }),
    }),
    {
      name: "braavolabs-auth",
      storage: createJSONStorage(() => secureStorage),
      onRehydrateStorage: () => (state, error) => {
        // Always mark hydrated so the splash never hangs — even if the
        // secure-store read failed (locked / unavailable keychain, missing
        // entitlement, corrupt value). A failed read just means "no
        // session" → the user lands on /(auth)/login, the correct fallback.
        if (error) {
          console.warn(
            "[store] secure rehydrate failed; continuing unauthenticated",
            error,
          );
        }
        useAppStore.setState({ hydrated: true });
      },
    },
  ),
);

// Wire the offlineMode accessor into apiFetch (E8) so the egress choke-point
// can read the user's offline preference without importing the store into
// api.ts (avoids a circular import; keeps lib/offlineRouting.ts pure). Mirrors
// the setApiRefreshHook wiring below.
setOfflineModeAccessor(() => useAppStore.getState().offlineMode);

// Wire the refresh hook into apiFetch so 401 responses transparently
// retry once with a fresh access token. Returning null tells apiFetch
// to surface the 401 as ApiError(401), which the auth guard catches
// and bounces the user back to the login screen.
//
// The server's /auth/refresh now returns the canonical `{ token,
// refreshToken, user, tenant }` so a role / tenant change since the
// access token was issued (invite, kick, role downgrade) propagates
// to the client immediately. Earlier this path reused the cached
// `tenantId` and `user` from state — which would leave the device
// pointing at a stale workspace until the next full sign-in.
setApiRefreshHook(async () => {
  const { refreshToken, setAuth, clearAuth } = useAppStore.getState();
  if (!refreshToken) return null;
  try {
    const next = await api.refresh(refreshToken);
    const nextUser = next.user
      ? { id: next.user.id, email: next.user.email, name: next.user.name }
      : useAppStore.getState().user;
    const nextTenantId = next.tenant?.id ?? useAppStore.getState().tenantId ?? "";
    setAuth(next.token, nextTenantId, nextUser, next.refreshToken);
    return next.token;
  } catch {
    // Refresh itself failed — wipe local auth so guards redirect.
    clearAuth();
    return null;
  }
});
