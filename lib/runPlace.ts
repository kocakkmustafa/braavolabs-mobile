const FRESH_MS = 60_000;
const seen = new WeakMap<object, number>();

/** `executionHost` of a list row (GET /runs, GET /dashboard/runs). Only the two exact words count, only while the run runs. */
export function runPlace(run: object): "server" | "computer" | null {
  const { status, executionHost } = run as { status?: unknown; executionHost?: unknown };
  return status === "RUNNING" && (executionHost === "server" || executionHost === "computer") ? executionHost : null;
}

/** Notes when these rows arrived. Called where the answer comes in: a row can be drawn for the first time much later ("Load more"). */
export function stampRuns<T extends { runs: unknown }>(answer: T, now = Date.now()): T {
  if (Array.isArray(answer?.runs)) {
    for (const run of answer.runs) if (run && typeof run === "object" && !seen.has(run)) seen.set(run, now);
  }
  return answer;
}

/** Until when the place of this row may be shown. A row whose arrival is not known shows none. */
export function runPlaceUntil(run: object): number {
  const arrived = seen.get(run);
  return arrived === undefined ? 0 : arrived + FRESH_MS;
}
