/**
 * Run.status — the pipeline run lifecycle values.
 *
 * The list equals the platform contract (BRA-115 golden vectors,
 * `constants.runStatuses`); `lib/runStatus.test.ts` compares it with
 * `lib/contract/run-statuses.json`. Contract changes go to the platform first,
 * clients second. A status outside this list (a newer server, a legacy value)
 * must never be shown as raw backend text or crash a screen: it renders as
 * "Unknown", is not polled as live and cannot be stopped from the phone.
 */
export const RUN_STATUSES = [
  "PENDING",
  "RUNNING",
  "PAUSED",
  "WAITING_APPROVAL",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

const KNOWN: ReadonlySet<string> = new Set(RUN_STATUSES);

// RN has no EventSource; the run detail polls while the run can still change.
const LIVE: ReadonlySet<string> = new Set<RunStatus>(["PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL"]);
// Mirrors the existing /runs/:id/stop contract; PENDING is not stoppable there.
const STOPPABLE: ReadonlySet<string> = new Set<RunStatus>(["RUNNING", "PAUSED", "WAITING_APPROVAL"]);

export function isKnownRunStatus(value: unknown): value is RunStatus {
  return typeof value === "string" && KNOWN.has(value);
}

export function isLiveRunStatus(value: unknown): boolean {
  return typeof value === "string" && LIVE.has(value);
}

export function isStoppableRunStatus(value: unknown): boolean {
  return typeof value === "string" && STOPPABLE.has(value);
}

/** i18n key for a run status; anything outside the contract is "Unknown". */
export function runStatusLabelKey(value: unknown): string {
  return isKnownRunStatus(value) ? `status.${value.toLowerCase()}` : "status.unknown";
}

/** The milestone a paused run waits for, from GET /runs/:id. `name` is empty when the server gave none.
 * Null: the run is not paused, or it waits for something this version does not know. */
export function milestoneWait(run: { status?: unknown; waitingFor?: unknown }): { name: string } | null {
  const wait = run.waitingFor as { kind?: unknown; name?: unknown } | null | undefined;
  if (run.status !== "PAUSED" || wait?.kind !== "milestone") return null;
  return { name: typeof wait.name === "string" ? Array.from(wait.name).slice(0, 160).join("") : "" };
}
