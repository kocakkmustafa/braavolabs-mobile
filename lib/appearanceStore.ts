import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import type { AppearancePreference } from "./palette";

export const APPEARANCE_KEY = "braavolabs.appearance.v1";
export const APPEARANCE_READ_TIMEOUT_MS = 2000;
type Storage = Pick<typeof AsyncStorage, "getItem" | "setItem">;
interface AppearanceState {
  preference: AppearancePreference;
  hydrated: boolean;
  persistenceFailed: boolean;
  hydrate: () => Promise<void>;
  setPreference: (preference: AppearancePreference) => Promise<void>;
}

/** Device appearance is deliberately separate from encrypted account/session data. */
export function createAppearanceStore(storage: Storage) {
  let revision = 0;
  let hydration: Promise<void> | undefined;
  let writes = Promise.resolve();
  return create<AppearanceState>((set, get) => ({
    preference: "system",
    hydrated: false,
    persistenceFailed: false,
    hydrate: () => {
      if (get().hydrated) return Promise.resolve();
      if (hydration) return hydration;
      const startedAt = revision;
      hydration = (async () => {
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
          const saved = await Promise.race([
            storage.getItem(APPEARANCE_KEY),
            new Promise<null>((resolve) => {
              deadline = setTimeout(() => resolve(null), APPEARANCE_READ_TIMEOUT_MS);
            }),
          ]);
          if (startedAt === revision && (saved === "system" || saved === "light" || saved === "dark")) {
            set({ preference: saved });
          }
        } catch {
          // Storage unavailability must not block launch or the current selection.
        } finally {
          clearTimeout(deadline);
          set({ hydrated: true });
        }
      })();
      return hydration;
    },
    setPreference: (preference) => {
      revision += 1;
      const currentRevision = revision;
      set({ preference, persistenceFailed: false });
      // Ordered writes ensure rapid taps cannot leave an older choice on disk.
      writes = writes.then(() => storage.setItem(APPEARANCE_KEY, preference)).then(() => {
        if (revision === currentRevision) set({ persistenceFailed: false });
      }).catch(() => {
        if (revision === currentRevision) set({ persistenceFailed: true });
      });
      return writes;
    },
  }));
}

export const useAppearanceStore = createAppearanceStore(AsyncStorage);
