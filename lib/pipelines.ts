/**
 * Always-on job (pipeline) presentation — pure core.
 *
 * WHY THIS EXISTS: the "Sürekli işler" section on the Company surface used to
 * read `pipeline.status` and `pipeline.lastRun` inline. Neither field is on
 * the wire. `lib/api.ts` declared `status: string` (required), so tsc was
 * happy and every unit test passed, but the first render against a real
 * tenant threw `Cannot read property 'toLowerCase' of undefined` and the
 * whole Company surface fell into the error boundary. Verified against
 * production 2026-07-25 — `GET /companies/:id`, `GET /pipelines` and
 * `GET /pipelines/scheduled` all return:
 *
 *   { enabled, schedule, trigger, pipelineType, lastRunAt, steps, ... }
 *
 * and never `status` or `lastRun`. Everything below is derived ONLY from
 * fields that actually arrive, so a missing/renamed field degrades to a
 * caption instead of a crash.
 *
 * HONESTY RULES (kept from UM3b, now on a true premise):
 *  - Never invent a schedule. `schedule` IS on the wire (e.g. "0 10 * * 0"),
 *    but a raw cron string is not a user-facing sentence, so it is not
 *    rendered here — surfacing it is a design call, not a bug fix.
 *  - A SCHEDULED job that has never run is a REAL problem, not a normal
 *    idle state, so it gets the warning tone rather than the quiet one
 *    (same rule the desktop Company surface applies to unscheduled jobs).
 */

export type JobTone = "quiet" | "muted" | "warning";

export interface JobLike {
  enabled?: boolean;
  trigger?: string | null;
  lastRunAt?: string | null;
}

export interface JobCaption {
  /** i18n key, or null when `agoFrom` should be rendered instead. */
  labelKey: string | null;
  /** ISO timestamp to run through timeAgo(), or null. */
  agoFrom: string | null;
  tone: JobTone;
}

/**
 * What the right-hand column of a job row says.
 *
 * Order matters: "paused" wins over run history because a disabled job will
 * not run again no matter how recently it last did — showing "2 days ago"
 * for a switched-off job would read as healthy.
 */
export function describeJob(job: JobLike): JobCaption {
  if (job.enabled === false) {
    return { labelKey: "job.paused", agoFrom: null, tone: "muted" };
  }
  if (job.lastRunAt) {
    return { labelKey: null, agoFrom: job.lastRunAt, tone: "quiet" };
  }
  if ((job.trigger ?? "").toUpperCase() === "SCHEDULED") {
    // Scheduled but never fired — the scheduler never picked it up.
    return { labelKey: "job.neverRun", agoFrom: null, tone: "warning" };
  }
  return { labelKey: "job.manual", agoFrom: null, tone: "quiet" };
}
