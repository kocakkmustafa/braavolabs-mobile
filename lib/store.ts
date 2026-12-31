import { createTabDecisions } from "./tabDecisions";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { secureStorage } from "./secureStorage";
import { api, ApiError, setApiRefreshHook, setAuthSessionAccessor, setOfflineModeAccessor, type AuthSessionSnapshot } from "./api";
import type { ChatMessage } from "./chat";
import { ACCOUNT_CLOSED, useClosedAccount } from "./closedAccount";
import { collectTyped, dropTyped, returnThread, sessionEnded } from "./endedSession";
import { configurePushOwnership, isPushOwnerRetired, pushSessionId, retirePushOwner } from "./pushOwnership";

/**
 * Cap on the mobile Ask thread kept in the (encrypted, but still
 * size-conscious) secure store — a long-running thread must not bloat it
 * unboundedly. Applied inside setChatMessages(), not at call sites.
 */
const MAX_PERSISTED_CHAT_MESSAGES = 40;
// Captured before each storage read. Zustand discards older overlapping
// hydration calls; this also protects against login/logout during that read.
let hydrationGeneration = 0;

function retirePreviousPushSession(state: { token: string | null; refreshToken: string | null }): void {
  // Capture both credentials before the synchronous owner boundary. Cleanup
  // is session scoped and must never log the next account out.
  const { token, refreshToken } = state;
  if (!token || !pushSessionId(token) || isPushOwnerRetired(token)) return;
  retirePushOwner(token);
  void api.revokePushSession(token, refreshToken ?? undefined).catch(() => {
    console.warn("[push] Previous session revocation failed; registration remains retired locally");
  });
}

interface AppState {
  /** Runtime boundary; excluded from persistence. Refresh keeps it stable. */
  sessionGeneration: number;
  token: string | null;
  refreshToken: string | null;
  tenantId: string | null;
  user: { id: string; email: string; name: string | null } | null;
  hydrated: boolean;
  /**
   * Block-new-AI-requests preference. When true, apiFetch (via
   * lib/offlineRouting) BLOCKS server-orchestrated runs and single-shot AI
   * helpers rather than silently sending them to the cloud. There is no local
   * inference. It's a device preference, not session state, so clearAuth()
   * leaves it untouched on logout.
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
  /** The user id that said yes to crash reports on this phone; null = nobody. Default off. */
  crashReportsBy: string | null;
  /** Reports stored before the last yes or no are still to be deleted (lib/crashReports.ts). */
  crashReportsStale: boolean;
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
  setCrashReports: (on: boolean) => void;
  setChatMessages: (messages: ChatMessage[]) => void;
  clearChatMessages: () => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      sessionGeneration: 0,
      token: null,
      refreshToken: null,
      tenantId: null,
      user: null,
      hydrated: false,
      offlineMode: false,
      chatMessages: [],
      approvalsOnPhone: true,
      reduceMotionPref: false,
      crashReportsBy: null,
      crashReportsStale: false,
      aiConsentAt: null,
      consentSheetVisible: false,
      setAiConsentAt: (v) => set({ aiConsentAt: v }),
      setConsentSheetVisible: (v) => set({ consentSheetVisible: v }),
      setAuth: (token, tenantId, user, refreshToken) =>
        set((state) => {
          retirePreviousPushSession(state);
          const thread = returnThread({ userId: user?.id ?? null, tenantId });
          return {
          token, tenantId, user, refreshToken: refreshToken ?? null,
          sessionGeneration: state.sessionGeneration + 1,
          ...(state.user?.id !== user?.id || state.tenantId !== tenantId
            ? { chatMessages: thread, aiConsentAt: null, consentSheetVisible: false }
            : {}),
        }; }),
      // Reset aiConsentAt on sign-out: it is persisted, so without this a
      // previous account's consent timestamp could rehydrate and pass the
      // run-trigger gate for the NEXT user before /users/me corrects it.
      // chatMessages is reset for the same reason — it's per-account (see
      // the field doc comment above), unlike offlineMode/approvalsOnPhone/
      // reduceMotionPref, which are device prefs clearAuth leaves alone.
      clearAuth: () =>
        set((state) => {
          retirePreviousPushSession(state);
          dropTyped();
          return {
          sessionGeneration: state.sessionGeneration + 1,
          token: null,
          tenantId: null,
          refreshToken: null,
          user: null,
          aiConsentAt: null,
          consentSheetVisible: false,
          chatMessages: [],
        }; }),
      setUser: (user) => set((state) => {
        if (state.user?.id !== user?.id) retirePreviousPushSession(state);
        return {
        user,
        ...(state.user?.id !== user?.id
          ? { sessionGeneration: state.sessionGeneration + 1, chatMessages: [], aiConsentAt: null, consentSheetVisible: false }
          : {}),
      }; }),
      setOfflineMode: (offlineMode) => set({ offlineMode }),
      setApprovalsOnPhone: (v) => set({ approvalsOnPhone: v }),
      setReduceMotionPref: (v) => set({ reduceMotionPref: v }),
      setCrashReports: (on) => set((state) => ({
        crashReportsBy: on ? state.user?.id ?? null : null, crashReportsStale: true,
      })),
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
      partialize: ({ sessionGeneration: _generation, ...state }) => state,
      merge: (persisted, current) => {
        // The read may contain A while the runtime has already logged in B
        // or signed out. Preserve that newer generation and all its state.
        if (current.sessionGeneration !== hydrationGeneration) return current;
        // Normal hydration establishes a runtime owner; a serialized counter
        // must never restore an earlier generation.
        return {
          ...current, ...(persisted as Partial<AppState>),
          sessionGeneration: current.sessionGeneration + 1,
        };
      },
      onRehydrateStorage: (state) => {
        hydrationGeneration = state.sessionGeneration;
        return (_state, error) => {
          // Finish even when the keychain read fails. Keep the current owner
          // intact; without a newer login the anonymous defaults remain.
          if (error) {
            console.warn(
              "[store] secure rehydrate failed; keeping current session",
              error,
            );
          }
          useAppStore.setState({ hydrated: true });
        };
      },
    },
  ),
);

export function getAuthSessionSnapshot(): AuthSessionSnapshot {
  const state = useAppStore.getState();
  return { generation: state.sessionGeneration, token: state.token,
    userId: state.user?.id ?? null, tenantId: state.tenantId };
}

/** Anonymous auth flows also have an owner; token rotation preserves it. */
export function isAuthSessionCurrent(session: AuthSessionSnapshot): boolean {
  const current = getAuthSessionSnapshot();
  return (current.token === null) === (session.token === null) && current.generation === session.generation &&
    current.userId === session.userId && current.tenantId === session.tenantId;
}

// Wire the offlineMode accessor into apiFetch (E8) so the egress choke-point
// can read the user's offline preference without importing the store into
// api.ts (avoids a circular import; keeps lib/offlineRouting.ts pure). Mirrors
// the setApiRefreshHook wiring below.
setOfflineModeAccessor(() => useAppStore.getState().offlineMode);
setAuthSessionAccessor(getAuthSessionSnapshot);
configurePushOwnership(secureStorage, () => ({ ...getAuthSessionSnapshot(), refreshToken: useAppStore.getState().refreshToken }));
// Kept outside persisted Zustand state: neither approval IDs nor listeners belong on disk.
let tabDecisions = createTabDecisions();
export const getTabDecisions = () => tabDecisions;

useAppStore.subscribe((state, previous) => {
  if (state.sessionGeneration !== previous.sessionGeneration) {
    tabDecisions = createTabDecisions();
    if (state.user?.id !== previous.user?.id || state.tenantId !== previous.tenantId ||
        pushSessionId(state.token) !== pushSessionId(previous.token)) retirePreviousPushSession(previous);
    // Drop retired bearer lineage immediately at logout/login/owner changes;
    // an old detached refresh still cannot clear the next promise's identity.
    setAuthSessionAccessor(getAuthSessionSnapshot);
  }
});

// Wire the refresh hook into apiFetch so 401 responses transparently
// retry once with a fresh access token. Transient refresh failures surface the
// original 401 while retaining local data. Current-session refresh revocation
// clears auth so the token-based guard returns the user to the login screen.
//
// The server's /auth/refresh now returns the canonical `{ token,
// refreshToken, user, tenant }` so a role / tenant change since the
// access token was issued (invite, kick, role downgrade) propagates
// to the client immediately. Earlier this path reused the cached
// `tenantId` and `user` from state — which would leave the device
// pointing at a stale workspace until the next full sign-in.
setApiRefreshHook(async (requestedSession) => {
  const session = getAuthSessionSnapshot();
  const { refreshToken } = useAppStore.getState();
  if (!session.token || !refreshToken || (requestedSession && !isAuthSessionCurrent(requestedSession))) return null;
  const stillOwnsRefresh = () => isAuthSessionCurrent(session) &&
    useAppStore.getState().token === session.token && useAppStore.getState().refreshToken === refreshToken;
  try {
    const next = await api.refresh(refreshToken);
    if (!stillOwnsRefresh()) return null;
    const current = useAppStore.getState();
    const nextUser = next.user
      ? { id: next.user.id, email: next.user.email, name: next.user.name }
      : current.user;
    const nextTenantId = next.tenant?.id ?? current.tenantId ?? "";
    const boundary = (nextUser?.id ?? null) !== session.userId || nextTenantId !== session.tenantId ||
      pushSessionId(next.token) !== pushSessionId(session.token);
    // Refresh preserves this session unless the canonical account/tenant
    // actually changed. In that case discard per-owner data and forbid replay.
    useAppStore.setState({
      token: next.token, refreshToken: next.refreshToken ?? null, user: nextUser, tenantId: nextTenantId,
      ...(boundary ? { sessionGeneration: current.sessionGeneration + 1,
        chatMessages: [], aiConsentAt: null, consentSheetVisible: false } : {}),
    });
    return boundary ? null : next.token;
  } catch (error) {
    // A transport outage or server 5xx cannot revoke consent/private history.
    // A late A failure is equally unable to clear a newly authenticated B.
    if (stillOwnsRefresh() && error instanceof ApiError &&
        (error.status === 401 || error.code === ACCOUNT_CLOSED)) {
      const typed = collectTyped(session, useAppStore.getState().chatMessages);
      // The server refused this refresh token: nothing sends it again, the push cleanup of clearAuth neither.
      useAppStore.setState({ refreshToken: null });
      useAppStore.getState().clearAuth();
      // The closed-account notice says more than this sentence, and nothing of that account comes back.
      if (error.code !== ACCOUNT_CLOSED && !useClosedAccount.getState().open) sessionEnded(typed);
    }
    return null;
  }
});
