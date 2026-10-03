import { useEffect } from "react";
import { useRouter, useSegments } from "expo-router";
import { useAppStore } from "./store";

/**
 * Redirect to /login if the user isn't authenticated. Returns
 * `{ token, hydrated }` so screens can render a spinner during the
 * brief hydration window.
 */
export function useAuthGuard() {
  const router = useRouter();
  const token = useAppStore((s) => s.token);
  const hydrated = useAppStore((s) => s.hydrated);
  const segments = useSegments();
  const routeKey = segments.join("/");
  const isAuthRoute = segments[0] === "(auth)";

  useEffect(() => {
    // Navigation can retain this guard after logout. An anonymous deep link
    // must redirect again even when auth state has not changed. The auth
    // group stays accessible and must not trigger a login redirect loop.
    // A login may finish after this render but before the passive effect.
    // Re-read at dispatch so its stale anonymous snapshot cannot undo login.
    const current = useAppStore.getState();
    if (current.hydrated && !current.token && !isAuthRoute) {
      router.replace("/(auth)/login");
    }
  }, [hydrated, token, router, routeKey, isAuthRoute]);

  return { token, hydrated };
}
