import { useSyncExternalStore } from "react";

/**
 * MOB-13: where a start from a shared draft stands, outside any component. The control that sent it can unmount at any
 * time (another screen, an emptied draft), so every new one must still see a start on its way and an unanswered one.
 * In memory only and per login session: another account never sees it, and an app restart forgets it.
 */
export type DraftStartStatus = "idle" | "pending" | "unconfirmed";

let state: { generation: number; status: DraftStartStatus } = { generation: -1, status: "idle" };
const listeners = new Set<() => void>();
const write = (generation: number, status: DraftStartStatus) => {
  state = { generation, status };
  listeners.forEach(listener => listener());
};

export function draftStartStatus(generation: number): DraftStartStatus {
  return state.generation === generation ? state.status : "idle";
}

/** Synchronous: of two taps, in one control or in two, only the first may go on. Going on also accepts an earlier warning. */
export function claimDraftStart(generation: number): boolean {
  if (draftStartStatus(generation) === "pending") return false;
  write(generation, "pending");
  return true;
}

/** The end of a claimed start, or of its warning. A late end from an earlier session changes nothing. */
export function settleDraftStart(generation: number, status: "idle" | "unconfirmed"): void {
  if (state.generation === generation) write(generation, status);
}

export function useDraftStartStatus(generation: number): DraftStartStatus {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => draftStartStatus(generation),
    () => "idle",
  );
}
