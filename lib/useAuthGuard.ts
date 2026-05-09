import { useEffect } from "react";
import { useRouter } from "expo-router";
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

  useEffect(() => {
    if (hydrated && !token) {
      router.replace("/(auth)/login");
    }
  }, [hydrated, token, router]);

  return { token, hydrated };
}
