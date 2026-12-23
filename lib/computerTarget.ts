/**
 * KOD-02 / MOB-06: a run started for one of the person's own computers (platform modules/run/computer-target.md).
 * Reading the server's answers and the switch; no network and no screen. The hook is lib/useComputerTarget.ts.
 */
import { safeLabel, type CodeTaskBlock, type EnrolledComputer } from "./codeTaskDispatch";

/**
 * Build-time switch, OFF. While it is off every launch is the one from before and no computer is read or shown.
 * On, it still does nothing until the server says `computerTask` (its own switch COMPUTER_TARGET).
 */
export const computerTargetEnabled = () => process.env.EXPO_PUBLIC_COMPUTER_TARGET === "1";

/** Whether this pipeline must be started for a computer. Only the server's own word counts. */
export const isComputerTask = (pipeline: { computerTask?: unknown } | null | undefined): boolean =>
  computerTargetEnabled() && pipeline?.computerTask === true;

/** What the task will run, or null when the server did not say. The start is refused without it. */
export function taskWork(pipeline: { computerWork?: unknown } | null | undefined): { text: string; hash: string } | null {
  const work = pipeline?.computerWork as { text?: unknown; hash?: unknown } | null | undefined;
  return typeof work?.text === "string" && work.text !== "" && typeof work.hash === "string" && /^[0-9a-f]{64}$/.test(work.hash)
    ? { text: work.text, hash: work.hash } : null;
}

/** The server's list, or null for anything that is not one. An entry without a name keeps an empty label. */
export function parseComputers(raw: unknown): EnrolledComputer[] | null {
  const list = (raw as { computers?: unknown } | null | undefined)?.computers;
  if (!Array.isArray(list)) return null;
  const out: EnrolledComputer[] = [];
  for (const row of list as ({ computerId?: unknown; name?: unknown; revoked?: unknown } | null)[]) {
    if (!row || typeof row.computerId !== "string") return null;
    if (row.name !== null && typeof row.name !== "string") return null;
    out.push({ computerId: row.computerId, label: row.name ?? "", revoked: row.revoked as boolean });
  }
  return out;
}

/** The name as it will be stored and shown, or null when it cannot tell a computer apart (the server allows 64 characters). */
export function computerName(text: string): string | null {
  const name = safeLabel(text);
  return name && Array.from(name).length <= 64 ? name : null;
}

/** Text key for a launch the phone's own check stopped. */
export function blockKey(block: CodeTaskBlock): string {
  if (typeof block === "object") return block.key;
  if (block === "no_target" || block === "not_acknowledged") return "codeTask.chooseFirst";
  return block === "no_computers" ? "codeTask.listEmpty" : "codeTask.gone";
}

/** Text key for a launch the server refused because of the computer, or null when the answer says nothing about it. */
export function refusalKey(error: { code?: string }): string | null {
  switch (error.code) {
    case "COMPUTER_UNAVAILABLE": return "codeTask.gone";
    case "COMPUTER_OWNER_REQUIRED": return "codeTask.ownerRequired";
    case "COMPUTER_TASK_REQUIRED":
    case "COMPUTER_TASK_CHANGED": return "codeTask.changed";
    default: return null;
  }
}
