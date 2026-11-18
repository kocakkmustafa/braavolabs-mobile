/**
 * Emergency stop (Ilık Grafit M8): stops every run the server reports as
 * working, using only the existing per-run stop contract (`POST /runs/:id/stop`).
 * No new backend. Pure: the API calls are injected so it is unit-testable.
 *
 * Fail-closed: the list is paged to the end (bounded), and after the stop
 * pass it is listed AGAIN so a run on a later page or one that did not stop
 * is reported as still running, never as a silent success.
 */

/** Same set the run detail screen may stop (PENDING is not stoppable). */
export const STOPPABLE_RUN_STATUSES = ["RUNNING", "PAUSED", "WAITING_APPROVAL"] as const;

/**
 * Server buckets (`GET /runs?bucket=`, see inboxModel INBOX_BUCKETS) that can
 * hold a stoppable run: working = RUNNING, needs_approval = WAITING_APPROVAL,
 * stuck = PAUSED/stalled. `done` never holds one. Every pass queries all three.
 */
export const STOP_BUCKETS = ["working", "needs_approval", "stuck"] as const;
export type StopBucket = (typeof STOP_BUCKETS)[number];

/** Page cap for one listing pass (25 runs per page server-side). */
export const MAX_LIST_PAGES = 20;

export interface StoppableRun {
  id: string;
  status: string;
}

export interface RunsPage {
  runs: readonly StoppableRun[];
  nextCursor: string | null;
}

export interface EmergencyStopDeps {
  listPage: (bucket: StopBucket, cursor: string | null) => Promise<RunsPage>;
  stopRun: (runId: string) => Promise<unknown>;
  /** True when a stop error means the run is already gone/finished (404/409): not a failure. */
  isAlreadyDone?: (error: unknown) => boolean;
  maxPages?: number;
}

export interface EmergencyStopResult {
  /** Stoppable runs found in the first listing. */
  found: number;
  stopped: number;
  failed: number;
  /** Stop calls answered "already finished"; decided by the re-list, not counted as failures. */
  alreadyDone: number;
  /** Stoppable runs still listed as working after the stop pass. */
  remaining: number;
  /** A listing hit the page cap: some working runs may not have been seen. */
  truncated: boolean;
}

const isStoppable = (r: StoppableRun) =>
  (STOPPABLE_RUN_STATUSES as readonly string[]).includes((r.status ?? "").toUpperCase());

/**
 * Collect stoppable run ids across every stop bucket and page (deduplicated by
 * run id) until each nextCursor is null or the page cap is hit.
 */
export async function listAllWorking(
  listPage: EmergencyStopDeps["listPage"],
  maxPages = MAX_LIST_PAGES,
): Promise<{ ids: string[]; truncated: boolean }> {
  const ids = new Set<string>();
  let truncated = false;
  for (const bucket of STOP_BUCKETS) {
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    let done = false;
    for (let page = 0; page < maxPages && !done; page++) {
      const result: RunsPage = await listPage(bucket, cursor);
      for (const run of result.runs) if (isStoppable(run)) ids.add(run.id);
      if (result.nextCursor === null) done = true;
      // A cursor that repeats would loop forever: treat it as an incomplete list.
      else if (seenCursors.has(result.nextCursor)) break;
      else {
        seenCursors.add(result.nextCursor);
        cursor = result.nextCursor;
      }
    }
    if (!done) truncated = true;
  }
  return { ids: [...ids], truncated };
}

export async function stopAllWorkingRuns(deps: EmergencyStopDeps): Promise<EmergencyStopResult> {
  const first = await listAllWorking(deps.listPage, deps.maxPages);
  let stopped = 0;
  let failed = 0;
  let alreadyDone = 0;
  for (const id of first.ids) {
    try {
      await deps.stopRun(id);
      stopped++;
    } catch (e) {
      if (deps.isAlreadyDone?.(e)) alreadyDone++;
      else failed++;
    }
  }
  if (first.ids.length === 0 && !first.truncated) {
    return { found: 0, stopped: 0, failed: 0, alreadyDone: 0, remaining: 0, truncated: false };
  }
  // Re-list: the truth after stopping, not our own tally. A failure here
  // propagates so the caller cannot show success it did not verify.
  const after = await listAllWorking(deps.listPage, deps.maxPages);
  return {
    found: first.ids.length,
    stopped,
    failed,
    alreadyDone,
    remaining: after.ids.length,
    truncated: first.truncated || after.truncated,
  };
}

export type StopOutcomeKind = "remaining" | "truncated" | "none" | "partial" | "done";

/** The user-facing outcome. Success ("done"/"none") only when the verified re-list is clean. */
export function describeStopResult(r: EmergencyStopResult): { kind: StopOutcomeKind; clean: boolean } {
  if (r.remaining > 0) return { kind: "remaining", clean: false };
  if (r.truncated) return { kind: "truncated", clean: false };
  if (r.failed > 0) return { kind: "partial", clean: false };
  if (r.found === 0) return { kind: "none", clean: true };
  return { kind: "done", clean: true };
}

export type StopFlowOutcome =
  | { cancelled: true }
  | { cancelled: false; result: EmergencyStopResult; outcome: ReturnType<typeof describeStopResult> };

/** Confirm first; only a yes reaches the API. Cancelling lists and stops nothing. */
export async function emergencyStopFlow(
  confirm: () => Promise<boolean>,
  deps: EmergencyStopDeps,
): Promise<StopFlowOutcome> {
  if (!(await confirm())) return { cancelled: true };
  const result = await stopAllWorkingRuns(deps);
  return { cancelled: false, result, outcome: describeStopResult(result) };
}
