import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Zustand persist storage adapter that puts secrets behind
 * the OS keychain on iOS / EncryptedSharedPreferences on Android.
 *
 * Web policy: the Braavolabs companion is a native mobile app. The
 * `react-native-web` build target exists for dev tooling (snapshot
 * Storybook, automated visual diffs) but NEVER as a shipping surface
 * — refresh tokens in plain localStorage are XSS-readable, and we
 * already have a hardened web dashboard at braavolabs.com that uses
 * HttpOnly cookies via the OAuth exchange flow. A web build is a no-
 * op that throws on any auth write so accidental deployment fails
 * loudly instead of silently leaking JWTs.
 */
function refuseWeb(method: string): never {
  throw new Error(
    `secureStorage.${method} called on web — the mobile app intentionally has no web auth surface. ` +
      `Use the dashboard at braavolabs.com if you need a browser session.`,
  );
}

export const secureStorage = {
  getItem: async (name: string): Promise<string | null> => {
    if (Platform.OS === "web") {
      // Reads return null so the Zustand store rehydrates to its empty
      // initial state (unauthenticated) rather than crashing on every
      // hot-reload during a `react-native-web` dev cycle.
      return null;
    }
    return SecureStore.getItemAsync(name);
  },
  setItem: async (name: string, value: string): Promise<void> => {
    if (Platform.OS === "web") refuseWeb("setItem");
    await SecureStore.setItemAsync(name, value);
  },
  removeItem: async (name: string): Promise<void> => {
    if (Platform.OS === "web") {
      // removeItem is the sign-out path — make it a no-op so dev web
      // builds can still navigate cleanly.
      return;
    }
    await SecureStore.deleteItemAsync(name);
  },
};
