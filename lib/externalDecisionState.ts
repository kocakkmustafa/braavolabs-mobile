import { useSyncExternalStore } from "react";

/**
 * MOB-14: what is known about one control decision, kept outside the card. The home and approval screens take their
 * cards away while Face ID or another app is in front; a decision that was on its way must not come back as undecided.
 * Memory only, one entry per sign-in and approval.
 */
export type DecisionPhase =
  | { k: "idle" } | { k: "sending" } | { k: "checking" } | { k: "need_reason" } | { k: "unverified" }
  /**
   * Nothing was sent and it is still open (OTO-02): `say` is the sentence. `onlyNo`: the card as it was read when no yes was
   * possible; read again, it may take one, and the next yes asks the server anew.
   */
  | { k: "look"; say: string; onlyNo?: object }
  | { k: "done"; r: "approved" | "rejected" | "expired" | "refused" | "uncertain" };

const IDLE: DecisionPhase = { k: "idle" };
const phases = new Map<string, DecisionPhase>();
/** A reason being written, kept over the same gap. */
export const reasonDrafts = new Map<string, string>();
const listeners = new Set<() => void>();
const watch = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };

export const decisionKey = (generation: number, approvalId: string) => `${generation}:${approvalId}`;
export const readDecision = (key: string): DecisionPhase => phases.get(key) ?? IDLE;
export function writeDecision(key: string, phase: DecisionPhase): void {
  if (phase.k === "idle") phases.delete(key);
  else phases.set(key, phase);
  listeners.forEach(cb => cb());
}
export function useDecision(key: string): DecisionPhase {
  const read = () => readDecision(key);
  return useSyncExternalStore(watch, read, read);
}
