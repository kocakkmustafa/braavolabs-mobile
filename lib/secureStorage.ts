import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Zustand persist storage adapter that puts secrets behind
 * the OS keychain on iOS / EncryptedSharedPreferences on Android.
 * On web (used in dev for testing) it falls through to localStorage.
 */
export const secureStorage = {
  getItem: async (name: string): Promise<string | null> => {
    if (Platform.OS === "web") {
      return typeof window !== "undefined" ? window.localStorage.getItem(name) : null;
    }
    return SecureStore.getItemAsync(name);
  },
  setItem: async (name: string, value: string): Promise<void> => {
    if (Platform.OS === "web") {
      if (typeof window !== "undefined") window.localStorage.setItem(name, value);
      return;
    }
    await SecureStore.setItemAsync(name, value);
  },
  removeItem: async (name: string): Promise<void> => {
    if (Platform.OS === "web") {
      if (typeof window !== "undefined") window.localStorage.removeItem(name);
      return;
    }
    await SecureStore.deleteItemAsync(name);
  },
};
