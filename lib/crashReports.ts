import { setCrashReportsAllowed } from "./observability";
import { useAppStore } from "./store";

/** Crash reports leave this phone only for the signed-in person who said yes. */
export function followCrashConsent(): () => void {
  const apply = () => {
    const { token, user, crashReportsBy } = useAppStore.getState();
    setCrashReportsAllowed(!!token && !!user?.id && user.id === crashReportsBy).catch(() => {});
  };
  apply();
  return useAppStore.subscribe(apply);
}
