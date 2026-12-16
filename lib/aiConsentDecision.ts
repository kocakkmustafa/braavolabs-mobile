import { create } from "zustand";
import { useAppStore } from "./store";

// Both consent surfaces must share the same synchronous claim. No credentials
// or decision payloads belong in this transient state.
export const useConsentDecision = create<{ owner: number | null }>(() => ({ owner: null }));

export function claimConsentDecision(generation: number, granted: boolean) {
  const state = useAppStore.getState();
  if (state.sessionGeneration !== generation || !state.token ||
      !!state.aiConsentAt === granted || useConsentDecision.getState().owner === generation) return null;
  useConsentDecision.setState({ owner: generation });
  const claim = useConsentDecision.getState();
  return () => {
    if (useConsentDecision.getState() === claim) useConsentDecision.setState({ owner: null });
  };
}

// Reject impossible calendar dates that Date.parse silently rolls forward.
export function isConsentTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  if (!Number.isFinite(Date.parse(value))) return false;
  const date = value.slice(0, 10);
  return new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date;
}

export function confirmedConsent(result: { aiConsentAt: string | null }, granted: boolean): string | null {
  const value = result?.aiConsentAt;
  if (granted ? !isConsentTimestamp(value) : value !== null) {
    throw new Error("AI consent update was not confirmed");
  }
  return value;
}
