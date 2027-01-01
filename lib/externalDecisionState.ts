import { useSyncExternalStore } from "react";
import type { Approval } from "./api";
import type { ExternalControlView } from "./externalAutomation";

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
  // Undecided after all: the list has its card again.
  if (phase.k === "idle") heldCards = heldCards.filter(h => h.key !== key);
  listeners.forEach(cb => cb());
}
export function useDecision(key: string): DecisionPhase {
  const read = () => readDecision(key);
  return useSyncExternalStore(watch, read, read);
}

/**
 * A control whose answer nobody knows. The server may have taken it, so the next list can come without its card, and only
 * the card can look: it is kept until that is known and the person has read it.
 */
export type HeldControl = Readonly<{ key: string; generation: number; view: ExternalControlView; card: Approval }>;
let heldCards: readonly HeldControl[] = [];
const heldNow = () => heldCards;

export function holdControl(generation: number, view: ExternalControlView, card: Approval): void {
  const key = decisionKey(generation, view.approvalId);
  // What an earlier sign-in left is nobody's here.
  heldCards = [...heldCards.filter(h => h.generation === generation && h.key !== key), { key, generation, view, card }];
  listeners.forEach(cb => cb());
}
/** The person leaves the screen: what is known by now was read. */
export function letGoOfKnown(): void {
  const open = heldCards.filter(h => { const phase = readDecision(h.key); return phase.k === "checking" || (phase.k === "done" && phase.r === "uncertain"); });
  if (open.length === heldCards.length) return;
  heldCards = open;
  listeners.forEach(cb => cb());
}
/** Those of this sign-in that the screen does not draw anyway. */
export function useHeldControls(generation: number, drawn: readonly { id: string }[]): HeldControl[] {
  return useSyncExternalStore(watch, heldNow, heldNow).filter(h => h.generation === generation && !drawn.some(card => card.id === h.view.approvalId));
}
