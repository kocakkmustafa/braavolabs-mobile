import { create } from "zustand";

/** Ephemeral outcome only: never persisted and independent of private auth state. */
export const useAccountDeletionNotice = create<{ appleAccessRemovalRequired: boolean | null }>(() => ({
  appleAccessRemovalRequired: null,
}));

export function showAccountDeletionNotice(appleAccessRemovalRequired: boolean): void {
  useAccountDeletionNotice.setState({ appleAccessRemovalRequired: appleAccessRemovalRequired === true });
}

export function dismissAccountDeletionNotice(): void {
  useAccountDeletionNotice.setState({ appleAccessRemovalRequired: null });
}

export const APPLE_ACCESS_REMOVAL_URL = "https://support.apple.com/102571";
