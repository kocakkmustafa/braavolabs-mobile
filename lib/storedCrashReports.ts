import { Directory, Paths } from "expo-file-system";

// The native SDK's own folders in the app cache: "sentry" on Android, the others on iOS.
const FOLDERS = ["sentry", "io.sentry", "SentryCrash", "KSCrash"];

/** Removes every report the native SDK still holds on this phone. Call only while the SDK is closed. */
export function deleteStoredCrashReports(): void {
  for (const name of FOLDERS) {
    const folder = new Directory(Paths.cache, name);
    if (folder.exists) folder.delete();
  }
}
