import { useSyncExternalStore } from "react";

/**
 * MOB-13: where a start from a shared draft stands, outside any component. The control that sent it can unmount at any
 * time (another screen, an emptied draft), so every new one must still see a start on its way and an unanswered one.
 * In memory only and per login session: another account never sees it, and an app restart forgets it.
 */
export type DraftStartState = {
  /** A start is on its way. */
  pending: boolean;
  /** An earlier start was never answered: its run may exist. */
  unconfirmed: boolean;
};
/** How a claimed start ended. "not-sent": nothing left the phone, so an earlier unanswered start is still unanswered. */
export type DraftStartEnd = "acknowledged" | "refused" | "unconfirmed" | "not-sent";

const IDLE: DraftStartState = { pending: false, unconfirmed: false };
let state: DraftStartState & { generation: number } = { ...IDLE, generation: -1 };
const listeners = new Set<() => void>();
const write = (generation: number, next: DraftStartState) => {
  state = { ...next, generation };
  listeners.forEach(listener => listener());
};

export function draftStartState(generation: number): DraftStartState {
  return state.generation === generation ? state : IDLE;
}

/** Synchronous: of two taps, in one control or in two, only the first may go on. An earlier warning stays. */
export function claimDraftStart(generation: number): boolean {
  const { pending, unconfirmed } = draftStartState(generation);
  if (pending) return false;
  write(generation, { pending: true, unconfirmed });
  return true;
}

/** The end of a claimed start. A late end from an earlier session changes nothing. */
export function settleDraftStart(generation: number, end: DraftStartEnd): void {
  if (state.generation !== generation) return;
  write(generation, { pending: false, unconfirmed: end === "unconfirmed" || (end === "not-sent" && state.unconfirmed) });
}

/** The person went to look at the recent runs: the warning has done its work. */
export function clearDraftStartWarning(generation: number): void {
  if (state.generation === generation) write(generation, { pending: state.pending, unconfirmed: false });
}

export function useDraftStartState(generation: number): DraftStartState {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => draftStartState(generation),
    () => IDLE,
  );
}
