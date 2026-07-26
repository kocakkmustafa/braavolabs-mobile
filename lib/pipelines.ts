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
  /**
   * From `GET /pipelines/scheduled` only — the live scheduler's real next
   * fire time. Never derived from the cron string: a cron whose job the
   * scheduler never registered would otherwise show a confident next-run for
   * something that is silently not going to run.
   */
  nextRunAt?: string | null;
}

export interface JobCaption {
  /** i18n key, or null when a timestamp should be rendered instead. */
  labelKey: string | null;
  /** ISO timestamp to run through timeAgo(), or null. */
  agoFrom: string | null;
  /** ISO timestamp to render as "in X" — takes precedence over agoFrom. */
  dueAt: string | null;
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
    return { labelKey: "job.paused", agoFrom: null, dueAt: null, tone: "muted" };
  }
  // "What is about to happen" beats "what happened" on a monitoring surface —
  // but only when the SCHEDULER gave us a real time. Present only on
  // /pipelines/scheduled; absent everywhere else, which falls through to the
  // last run rather than inventing a schedule.
  if (job.nextRunAt) {
    return { labelKey: null, agoFrom: null, dueAt: job.nextRunAt, tone: "quiet" };
  }
  if (job.lastRunAt) {
    return { labelKey: null, agoFrom: job.lastRunAt, dueAt: null, tone: "quiet" };
  }
  if ((job.trigger ?? "").toUpperCase() === "SCHEDULED") {
    // Scheduled but never fired — the scheduler never picked it up.
    return { labelKey: "job.neverRun", agoFrom: null, dueAt: null, tone: "warning" };
  }
  return { labelKey: "job.manual", agoFrom: null, dueAt: null, tone: "quiet" };
}

/**
 * Lifecycle state of a job, for the dot + label on list rows.
 *
 * WHY NOT `pipeline.status`: it is not on the wire (see lib/api.ts). Screens
 * read it as `(p.status ?? "DRAFT")`, which never resolves to anything but
 * DRAFT — so every live, enabled, scheduled job in the Workflows list drew a
 * grey "draft" dot and announced itself as a draft to screen readers, and the
 * "N running" counter (`status === RUNNING|ACTIVE`) was structurally
 * incapable of ever leaving zero. Derived here from fields that exist.
 *
 * Note what is deliberately NOT here: "running". Whether a pipeline is
 * executing right now is a property of its RUNS, not of the pipeline record,
 * and no pipeline endpoint carries it. Inventing it from `lastRunAt` would be
 * a guess dressed as a fact.
 */
export type JobState = "scheduled" | "manual" | "paused" | "stalled";

export function jobState(job: JobLike): JobState {
  if (job.enabled === false) return "paused";
  const scheduled = (job.trigger ?? "").toUpperCase() === "SCHEDULED";
  if (scheduled) return job.lastRunAt ? "scheduled" : "stalled";
  return "manual";
}

/** StatusDot name per state — `stalled` borrows the failure colour on purpose. */
export const JOB_STATE_DOT: Record<JobState, "completed" | "paused" | "draft" | "failed"> = {
  scheduled: "completed",
  manual: "draft",
  paused: "paused",
  stalled: "failed",
};

/** i18n key per state. */
export const JOB_STATE_LABEL_KEY: Record<JobState, string> = {
  scheduled: "job.stateScheduled",
  manual: "job.stateManual",
  paused: "job.statePaused",
  stalled: "job.stateStalled",
};
