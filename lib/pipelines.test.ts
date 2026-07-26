import { describe, it, expect } from "vitest";
import { describeJob } from "./pipelines";

/**
 * The three payloads below are VERBATIM shapes returned by production on
 * 2026-07-25 for the App Review tenant (Helio Skincare). They are the
 * regression guard for the crash that took the Company surface down: the
 * screen read `status`/`lastRun`, neither of which the API sends.
 */
const WIRE_SCHEDULED_RAN = {
  name: "Content Publishing",
  enabled: true,
  schedule: "0 9 * * 1,3,5",
  trigger: "SCHEDULED",
  pipelineType: "SEQUENTIAL",
  lastRunAt: "2026-07-24T09:00:00.371Z",
};
const WIRE_MANUAL_NEVER_RAN = {
  name: "Outreach Drafts",
  enabled: true,
  schedule: null,
  trigger: "MANUAL",
  pipelineType: "SEQUENTIAL",
  lastRunAt: null,
};

describe("describeJob", () => {
  it("survives the exact production payload (no status, no lastRun)", () => {
    // The literal regression: any read of `.status` here used to throw.
    expect(() => describeJob(WIRE_SCHEDULED_RAN)).not.toThrow();
    expect(describeJob(WIRE_SCHEDULED_RAN)).toEqual({
      labelKey: null,
      agoFrom: "2026-07-24T09:00:00.371Z",
      dueAt: null,
      tone: "quiet",
    });
  });

  it("survives an empty object — a renamed field must not crash a surface", () => {
    expect(() => describeJob({})).not.toThrow();
    expect(describeJob({}).labelKey).toBe("job.manual");
  });

  it("manual job that never ran reads as manual, not as a failure", () => {
    expect(describeJob(WIRE_MANUAL_NEVER_RAN)).toEqual({
      labelKey: "job.manual",
      agoFrom: null,
      dueAt: null,
      tone: "quiet",
    });
  });

  it("SCHEDULED but never run is flagged, not shown as idle", () => {
    // A cron job the scheduler never picked up is a real bug in the tenant's
    // setup; it must not look the same as a manual job sitting quiet.
    const r = describeJob({ enabled: true, trigger: "SCHEDULED", lastRunAt: null });
    expect(r.labelKey).toBe("job.neverRun");
    expect(r.tone).toBe("warning");
  });

  it("trigger casing from the wire is not trusted", () => {
    expect(describeJob({ enabled: true, trigger: "scheduled", lastRunAt: null }).labelKey).toBe(
      "job.neverRun",
    );
  });

  it("paused beats run history — a disabled job must not look healthy", () => {
    // Without this ordering a switched-off job would render "1 day ago" and
    // read as running fine.
    const r = describeJob({ ...WIRE_SCHEDULED_RAN, enabled: false });
    expect(r.labelKey).toBe("job.paused");
    expect(r.agoFrom).toBeNull();
  });

  it("only `enabled === false` means paused (undefined is not disabled)", () => {
    expect(describeJob({ lastRunAt: "2026-07-24T09:00:00.371Z" }).agoFrom).not.toBeNull();
  });
});

describe("describeJob — next run (from /pipelines/scheduled)", () => {
  const future = "2099-01-01T00:00:00.000Z";

  it("prefers the scheduler's real next run over the last run", () => {
    // A monitoring surface should answer "what is about to happen", but only
    // when the scheduler actually gave us a time.
    const r = describeJob({ ...WIRE_SCHEDULED_RAN, nextRunAt: future });
    expect(r.dueAt).toBe(future);
    expect(r.agoFrom).toBeNull();
  });

  it("a paused job shows no next run even if one is attached", () => {
    // Disabled beats everything: a switched-off job is not about to run.
    const r = describeJob({ ...WIRE_SCHEDULED_RAN, nextRunAt: future, enabled: false });
    expect(r.labelKey).toBe("job.paused");
    expect(r.dueAt).toBeNull();
  });

  it("falls back to the last run when the scheduler has no next time", () => {
    // nextRunAt is null when no scheduler is registered for the cron — that
    // must NOT be papered over with a client-side guess from the cron string.
    const r = describeJob({ ...WIRE_SCHEDULED_RAN, nextRunAt: null });
    expect(r.dueAt).toBeNull();
    expect(r.agoFrom).toBe(WIRE_SCHEDULED_RAN.lastRunAt);
  });
});
