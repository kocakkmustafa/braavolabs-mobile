/**
 * KOD-02 b: what the person picked and confirmed on the computer picker, and how the launched run's observed place
 * reads afterwards. Pure logic: no network, no screen, no authority (the server enforces).
 */
import type { RunDetail } from "./api";
import { checkTarget, shortComputerId, verifyObservedMachine, type EnrolledComputer } from "./codeTaskDispatch";
import { computerLocation } from "./computerLocation";
import { isLiveRunStatus } from "./runStatus";

/** Both fields go to `planCodeTask` as they are. */
export interface ComputerChoice {
  targetId: string | null;
  acknowledgedShortId: string | null;
}

/** Nothing is ever preselected, not even the only computer of a list of one. */
export const NO_CHOICE: ComputerChoice = Object.freeze({ targetId: null, acknowledgedShortId: null });

/** Picking another computer drops the confirmation given for the previous one. */
export function pickComputer(choice: ComputerChoice, computerId: string): ComputerChoice {
  return choice.targetId === computerId ? choice : { targetId: computerId, acknowledgedShortId: null };
}

/** The tap on the short id. `shownShortId` is what the screen displayed; anything but the target's own id confirms nothing. */
export function confirmComputer(choice: ComputerChoice, shownShortId: string): ComputerChoice {
  const short = choice.targetId ? shortComputerId(choice.targetId) : null;
  return short !== null && short === shownShortId ? { ...choice, acknowledgedShortId: short } : choice;
}

export type ComputerRow =
  | { usable: true; computerId: string; label: string; shortId: string }
  | { usable: false; reason: "revoked" | "unsafe"; shortId: string | null };

/** One row per listed entry, in the server's order. `null` = the list was not read, which is not the same as an empty list. */
export function computerRows(list: readonly EnrolledComputer[] | null | undefined): ComputerRow[] | null {
  if (!Array.isArray(list)) return null;
  return list.map((c): ComputerRow => {
    const id: unknown = c?.computerId;
    const target = checkTarget(list, typeof id === "string" ? id : null);
    if (target.ok) return { usable: true, computerId: target.computerId, label: target.label, shortId: target.shortId };
    return { usable: false, reason: c?.revoked === true ? "revoked" : "unsafe", shortId: typeof id === "string" ? shortComputerId(id) : null };
  });
}

export type ChoiceState =
  | { kind: "none" }
  | { kind: "gone" }
  | { kind: "picked"; label: string; shortId: string; confirmed: boolean };

/** The choice read against the CURRENT list: a computer that left it, or was revoked, is no longer chosen. */
export function readChoice(list: readonly EnrolledComputer[] | null | undefined, choice: ComputerChoice): ChoiceState {
  if (!choice.targetId) return { kind: "none" };
  const target = checkTarget(list, choice.targetId);
  if (!target.ok) return { kind: "gone" };
  return { kind: "picked", label: target.label, shortId: target.shortId, confirmed: choice.acknowledgedShortId === target.shortId };
}

export type MachineNotice =
  | { kind: "match"; shortId: string }
  | { kind: "waiting" | "server" | "unconfirmed" }
  | { kind: "other"; seenShortId: string };

/**
 * How a launched run's place reads to the person. Only "match" is good news. Another computer is named by the id the
 * server reported; a finished run that never proved its computer is "unconfirmed", not "waiting" and not a success.
 */
export function machineNotice(run: RunDetail | null | undefined, targetId: string, expectedRunId: string): MachineNotice {
  const short = shortComputerId(targetId);
  // A different run or a malformed target says nothing about where THIS run is.
  if (!run || !short || !expectedRunId || run.id !== expectedRunId) return { kind: "unconfirmed" };
  switch (verifyObservedMachine(run, targetId, expectedRunId)) {
    case "match":
      return { kind: "match", shortId: short };
    case "wrong_host":
      return { kind: "server" };
    case "pending":
      return { kind: isLiveRunStatus(run.status) ? "waiting" : "unconfirmed" };
    case "other_computer": {
      const seen = computerLocation(run);
      return seen ? { kind: "other", seenShortId: seen.computer } : { kind: "unconfirmed" };
    }
    default:
      return { kind: "unconfirmed" };
  }
}
