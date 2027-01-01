import { setCrashReportsAllowed } from "./observability";
import { deleteStoredCrashReports } from "./storedCrashReports";
import { useAppStore } from "./store";

/** Crash reports leave this phone only for the signed-in person who said yes. */
export function followCrashConsent(): () => void {
  let deleting = false;
  const apply = () => {
    if (deleting) return;
    const { token, user, crashReportsBy, crashReportsStale } = useAppStore.getState();
    // A new yes or no: what was stored before it goes first, with the SDK closed. A failure keeps it closed.
    if (crashReportsStale) {
      deleting = true;
      setCrashReportsAllowed(false).then(() => {
        deleteStoredCrashReports();
        deleting = false;
        useAppStore.setState({ crashReportsStale: false });
        apply();
      }).catch(() => { deleting = false; });
      return;
    }
    setCrashReportsAllowed(!!token && !!user?.id && user.id === crashReportsBy).catch(() => {});
  };
  apply();
  return useAppStore.subscribe(apply);
}
