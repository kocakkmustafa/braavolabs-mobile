import type { RunDetail } from "./api";

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const instant = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;

/** MOB-05: since when the computer of the one running step has been asleep, in its own signed words as the server read
 *  them (`computerAsleep` of GET /runs/:id). Absent (older server, switch off) or not exactly about this step: null, and
 *  the host line reads as before. For display only: never a reason to stop, retry or approve anything. */
export function computerAsleepSince(run: RunDetail | null | undefined): string | null {
  const a = run?.computerAsleep;
  if (!run?.id || run.status !== "RUNNING" || run.executionHost !== "unknown" || !record(a) || a.runId !== run.id ||
      typeof a.computer !== "string" || !/^[a-f0-9]{12}$/.test(a.computer) || !instant(a.since) || !instant(a.startedAt) ||
      !Array.isArray(run.steps)) return null;
  const active = run.steps.filter(s => s?.status === "RUNNING");
  const step = active[0];
  if (active.length !== 1 || !step?.id || step.id !== a.stepId || step.startedAt !== a.startedAt) return null;
  return a.since;
}
