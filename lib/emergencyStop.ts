/**
 * Emergency stop (Ilık Grafit M8): stops every run the server reports as
 * working, using only the existing per-run stop contract (`POST /runs/:id/stop`).
 * No new backend. Pure: the API calls are injected so it is unit-testable.
 */

/** Same set the run detail screen may stop (PENDING is not stoppable). */
export const STOPPABLE_RUN_STATUSES = ["RUNNING", "PAUSED", "WAITING_APPROVAL"] as const;

export interface StoppableRun {
  id: string;
  status: string;
}

export interface EmergencyStopDeps {
  listWorking: () => Promise<readonly StoppableRun[]>;
  stopRun: (runId: string) => Promise<unknown>;
}

export interface EmergencyStopResult {
  /** Runs the server reported as working and stoppable. */
  found: number;
  stopped: number;
  failed: number;
}

export async function stopAllWorkingRuns(deps: EmergencyStopDeps): Promise<EmergencyStopResult> {
  const runs = (await deps.listWorking()).filter((r) =>
    (STOPPABLE_RUN_STATUSES as readonly string[]).includes((r.status ?? "").toUpperCase()),
  );
  const unique = [...new Set(runs.map((r) => r.id))];
  let stopped = 0;
  let failed = 0;
  for (const id of unique) {
    try {
      await deps.stopRun(id);
      stopped++;
    } catch {
      failed++;
    }
  }
  return { found: unique.length, stopped, failed };
}
