import type { Pipeline } from "./api";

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

export const SHOW_SCHEDULE_FAILURE_PAUSE = process.env.EXPO_PUBLIC_SCHEDULE_FAILURE_PAUSE === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
const revisionFormat = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Join snapshots from one refresh only. Neither list nor a previous failure
// count is evidence on its own. Reject ambiguous pipeline IDs on either side.
export function confirmedFailurePauses(jobs: Pipeline[], scheduled: Pipeline[]) {
  const unique = (rows: Pipeline[]) => {
    const index = new Map<string, Pipeline | null>();
    for (const row of rows) index.set(row.id, index.has(row.id) ? null : row);
    return index;
  };
  const entries = unique(scheduled);
  const confirmed = new Set<string>();
  for (const [id, job] of unique(jobs)) {
    const entry = entries.get(id);
    if (!job || !entry || typeof id !== "string" || !id.trim() ||
        typeof job.companyId !== "string" || !job.companyId.trim() || entry.companyId !== job.companyId ||
        // Membership in /pipelines/scheduled is authoritative when trigger is omitted.
        (job.trigger !== undefined && job.trigger !== "SCHEDULED") ||
        (entry.trigger !== undefined && entry.trigger !== "SCHEDULED") ||
        job.enabled !== false || entry.enabled !== false ||
        typeof job.scheduleRevision !== "string" || !revisionFormat.test(job.scheduleRevision) ||
        job.scheduleRevision !== entry.scheduleRevision ||
        job.pauseReason !== "consecutive_failures" || entry.pauseReason !== job.pauseReason ||
        typeof job.failureThreshold !== "number" || !Number.isSafeInteger(job.failureThreshold) ||
        job.failureThreshold <= 0 || entry.failureThreshold !== job.failureThreshold) continue;
    confirmed.add(id);
  }
  return confirmed;
}
