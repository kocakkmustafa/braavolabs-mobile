/**
 * KOD-02 b: what the person picked and confirmed on the computer picker, and how the launched run's observed place
 * reads afterwards. Pure logic: no network, no screen, no authority (the server enforces).
 */
import type { RunDetail } from "./api";
import { checkTarget, safeLabel, shortComputerId, verifyObservedMachine, type EnrolledComputer } from "./codeTaskDispatch";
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
  | { usable: false; reason: "revoked" | "unnamed" | "unsafe"; label: string; shortId: string | null };

/** One row per listed entry, in the server's order. `null` = the list was not read, which is not the same as an empty list. */
export function computerRows(list: readonly EnrolledComputer[] | null | undefined): ComputerRow[] | null {
  if (!Array.isArray(list)) return null;
  return list.map((c): ComputerRow => {
    const id: unknown = c?.computerId;
    const target = checkTarget(list, typeof id === "string" ? id : null);
    if (target.ok) return { usable: true, computerId: target.computerId, label: target.label, shortId: target.shortId };
    const shortId = typeof id === "string" ? shortComputerId(id) : null;
    // Only a name is missing, or the one it has cannot be shown: with another, the same entry would be usable. The person can give it one.
    const unnamed = c?.revoked === false && typeof c.label === "string" && safeLabel(c.label) === "" &&
      checkTarget(list.map((other) => (other === c ? { ...c, label: "x" } : other)), c.computerId).ok;
    return { usable: false, reason: c?.revoked === true ? "revoked" : unnamed ? "unnamed" : "unsafe", label: safeLabel(c?.label), shortId };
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

/** Call after each list read: a computer that went missing must be confirmed again if it returns. An unread list changes nothing. */
export function settleChoice(list: readonly EnrolledComputer[] | null | undefined, choice: ComputerChoice): ComputerChoice {
  return Array.isArray(list) && choice.acknowledgedShortId !== null && readChoice(list, choice).kind === "gone"
    ? { ...choice, acknowledgedShortId: null } : choice;
}

export type MachineNotice =
  | { kind: "match" | "lastMatch"; shortId: string }
  | { kind: "waiting" | "server" | "unconfirmed" }
  | { kind: "other" | "lastOther"; seenShortId: string };

/**
 * Which computers the run's settled computer steps used. The server stores the id in the step output
 * (`output.executor.computer`), but any step can write an output, so it counts only next to the server's own settlement
 * of that step (`executorSettlement`). One effect without a readable computer makes the answer "unknown".
 */
function settledOn(run: RunDetail, short: string): { kind: "none" | "unknown" | "chosen" } | { kind: "other"; computer: string } {
  const settlement = (run as { executorSettlement?: { steps?: unknown } | null }).executorSettlement;
  if (!settlement) return { kind: "none" };
  if (!Array.isArray(settlement.steps) || settlement.steps.length === 0 || !Array.isArray(run.steps)) return { kind: "unknown" };
  const effects = settlement.steps as ({ stepId?: unknown; status?: unknown } | null)[];
  let unknown = false;
  for (const effect of effects) {
    const step = run.steps.find((s) => s?.id === effect?.stepId) as
      | { status?: unknown; output?: { executor?: { computer?: unknown } | null } | null } | undefined;
    const computer = step?.status === "COMPLETED" ? step.output?.executor?.computer : undefined;
    if (effect?.status !== "succeeded" || effects.filter((e) => e?.stepId === effect.stepId).length !== 1 ||
        typeof computer !== "string" || !/^[a-f0-9]{12}$/.test(computer)) unknown = true;
    else if (computer !== short) return { kind: "other", computer };
  }
  return { kind: unknown ? "unknown" : "chosen" };
}

/**
 * How a launched run's place reads to the person. Good news is only "match" (now) and "lastMatch" (every settled computer
 * step was on the chosen computer). A step that ran elsewhere outranks a current match. `live` = the computer
 * observation's own lease (`ttlMs`, at most 15 s) has not run out; without it nothing is claimed about now.
 */
export function machineNotice(run: RunDetail | null | undefined, targetId: string, expectedRunId: string, live: boolean): MachineNotice {
  const short = shortComputerId(targetId);
  // A different run or a malformed target says nothing about where THIS run is.
  if (!run || !short || !expectedRunId || run.id !== expectedRunId) return { kind: "unconfirmed" };
  // The server's word that the step's computer lost access or was never proven (platform OTO-06) outranks every reading. It never
  // sends either together with a live assignment today (scheduled-host.ts, verifiedHost); if it ever does, that is no good news.
  // "offline" is not one of these: a healthy run passes through it between a claim, a report and the next heartbeat.
  const state = (run as { executorState?: unknown }).executorState;
  const doubted = state === "revoked" || state === "unverified";
  const check = verifyObservedMachine(run, targetId, expectedRunId);
  const seen = live ? computerLocation(run) : null;
  if (seen && check === "other_computer") return { kind: "other", seenShortId: seen.computer };
  const past = settledOn(run, short);
  if (past.kind === "other") return { kind: "lastOther", seenShortId: past.computer };
  if (seen && check === "match" && !doubted) return { kind: "match", shortId: short };
  if (check === "wrong_host") return { kind: "server" };
  if (check !== "pending" || doubted) return { kind: "unconfirmed" };
  if (past.kind === "chosen") return { kind: "lastMatch", shortId: short };
  return { kind: isLiveRunStatus(run.status) ? "waiting" : "unconfirmed" };
}
