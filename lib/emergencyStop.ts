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
  listPage: (cursor: string | null) => Promise<RunsPage>;
  stopRun: (runId: string) => Promise<unknown>;
  maxPages?: number;
}

export interface EmergencyStopResult {
  /** Stoppable runs found in the first listing. */
  found: number;
  stopped: number;
  failed: number;
  /** Stoppable runs still listed as working after the stop pass. */
  remaining: number;
  /** A listing hit the page cap: some working runs may not have been seen. */
  truncated: boolean;
}

const isStoppable = (r: StoppableRun) =>
  (STOPPABLE_RUN_STATUSES as readonly string[]).includes((r.status ?? "").toUpperCase());

/** Collect stoppable run ids across pages until nextCursor is null or the cap is hit. */
export async function listAllWorking(
  listPage: EmergencyStopDeps["listPage"],
  maxPages = MAX_LIST_PAGES,
): Promise<{ ids: string[]; truncated: boolean }> {
  const ids = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const result: RunsPage = await listPage(cursor);
    for (const run of result.runs) if (isStoppable(run)) ids.add(run.id);
    if (result.nextCursor === null) return { ids: [...ids], truncated: false };
    // A cursor that repeats would loop forever: treat it as an incomplete list.
    if (seenCursors.has(result.nextCursor)) return { ids: [...ids], truncated: true };
    seenCursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  return { ids: [...ids], truncated: true };
}

export async function stopAllWorkingRuns(deps: EmergencyStopDeps): Promise<EmergencyStopResult> {
  const first = await listAllWorking(deps.listPage, deps.maxPages);
  let stopped = 0;
  let failed = 0;
  for (const id of first.ids) {
    try {
      await deps.stopRun(id);
      stopped++;
    } catch {
      failed++;
    }
  }
  if (first.ids.length === 0 && !first.truncated) {
    return { found: 0, stopped: 0, failed: 0, remaining: 0, truncated: false };
  }
  // Re-list: the truth after stopping, not our own tally. A failure here
  // propagates so the caller cannot show success it did not verify.
  const after = await listAllWorking(deps.listPage, deps.maxPages);
  return {
    found: first.ids.length,
    stopped,
    failed,
    remaining: after.ids.length,
    truncated: first.truncated || after.truncated,
  };
}
