const FRESH_MS = 60_000;
const seen = new WeakMap<object, number>();

/** `executionHost` of a list row (GET /runs, GET /dashboard/runs). Only the two exact words count, only while the run runs. */
export function runPlace(run: object): "server" | "computer" | null {
  const { status, executionHost } = run as { status?: unknown; executionHost?: unknown };
  return status === "RUNNING" && (executionHost === "server" || executionHost === "computer") ? executionHost : null;
}

/** Until when the answer this row came with may be shown. Every answer makes new row objects, so a row's age starts when it is first drawn. */
export function runPlaceUntil(run: object, now = Date.now()): number {
  const first = seen.get(run) ?? now;
  seen.set(run, first);
  return first + FRESH_MS;
}
