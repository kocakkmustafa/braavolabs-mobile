import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { secureStorage } from "./secureStorage";
import { api, setApiRefreshHook } from "./api";

interface AppState {
  token: string | null;
  refreshToken: string | null;
  tenantId: string | null;
  user: { id: string; email: string; name: string | null } | null;
  hydrated: boolean;
  setAuth: (
    token: string,
    tenantId: string,
    user: AppState["user"],
    refreshToken?: string,
  ) => void;
  clearAuth: () => void;
  setUser: (user: AppState["user"]) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      token: null,
      refreshToken: null,
      tenantId: null,
      user: null,
      hydrated: false,
      setAuth: (token, tenantId, user, refreshToken) =>
        set({ token, tenantId, user, refreshToken: refreshToken ?? null }),
      clearAuth: () => set({ token: null, tenantId: null, refreshToken: null, user: null }),
      setUser: (user) => set({ user }),
    }),
    {
      name: "braavolabs-auth",
      storage: createJSONStorage(() => secureStorage),
      onRehydrateStorage: () => (state) => {
        if (state) state.hydrated = true;
      },
    },
  ),
);

// Wire the refresh hook into apiFetch so 401 responses transparently
// retry once with a fresh access token. Returning null tells apiFetch
// to surface the 401 as ApiError(401), which the auth guard catches
// and bounces the user back to the login screen.
setApiRefreshHook(async () => {
  const { refreshToken, setAuth, clearAuth, tenantId, user } = useAppStore.getState();
  if (!refreshToken || !user) return null;
  try {
    const next = await api.refresh(refreshToken);
    setAuth(next.token, tenantId ?? "", user, next.refreshToken);
    return next.token;
  } catch {
    // Refresh itself failed — wipe local auth so guards redirect.
    clearAuth();
    return null;
  }
});
