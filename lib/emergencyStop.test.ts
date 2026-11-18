import { describe, expect, it, vi } from "vitest";
import {
  STOP_BUCKETS,
  describeStopResult,
  emergencyStopFlow,
  listAllWorking,
  stopAllWorkingRuns,
  type RunsPage,
  type StopBucket,
} from "./emergencyStop";

type Seed = Partial<Record<StopBucket | "done", Array<{ id: string; status: string }>>>;

/** Fake server with per-bucket paging; stop removes a run from every bucket unless it is stuck. */
function fakeServer(seed: Seed, opts: { size?: number; stuck?: string[]; fail?: Record<string, Error> } = {}) {
  const size = opts.size ?? 2;
  const data: Record<string, Array<{ id: string; status: string }>> = {};
  for (const [bucket, runs] of Object.entries(seed)) data[bucket] = [...(runs ?? [])];
  const stuck = new Set(opts.stuck ?? []);
  const listPage = vi.fn(async (bucket: StopBucket, cursor: string | null): Promise<RunsPage> => {
    const all = data[bucket] ?? [];
    const start = cursor === null ? 0 : Number(cursor);
    return { runs: all.slice(start, start + size), nextCursor: start + size < all.length ? String(start + size) : null };
  });
  const stopRun = vi.fn(async (id: string) => {
    if (opts.fail?.[id]) throw opts.fail[id];
    if (!stuck.has(id)) for (const b of Object.keys(data)) data[b] = data[b].filter((r) => r.id !== id);
    return { success: true };
  });
  return { listPage, stopRun };
}

describe("listAllWorking", () => {
  it("queries every stop bucket and never the done bucket", async () => {
    const server = fakeServer({ working: [], needs_approval: [], stuck: [], done: [{ id: "old", status: "RUNNING" }] });
    await listAllWorking(server.listPage);
    expect([...new Set(server.listPage.mock.calls.map((c) => c[0]))]).toEqual([...STOP_BUCKETS]);
  });

  it("follows nextCursor across 2+ pages, deduplicates by run id, keeps only stoppable runs", async () => {
    const server = fakeServer({
      working: [{ id: "a", status: "RUNNING" }, { id: "x", status: "COMPLETED" }, { id: "b", status: "RUNNING" }],
      needs_approval: [{ id: "b", status: "WAITING_APPROVAL" }, { id: "c", status: "waiting_approval" }],
      stuck: [{ id: "p", status: "PENDING" }, { id: "d", status: "PAUSED" }],
    });
    const result = await listAllWorking(server.listPage);
    expect(result.truncated).toBe(false);
    expect(result.ids.sort()).toEqual(["a", "b", "c", "d"]);
    expect(server.listPage.mock.calls.filter((c) => c[0] === "working").map((c) => c[1])).toEqual([null, "2"]);
  });

  it("reports a truncated list when the page cap is hit", async () => {
    const listPage = vi.fn(async (_b: StopBucket, cursor: string | null) => ({
      runs: [{ id: `r${cursor ?? 0}`, status: "RUNNING" }],
      nextCursor: String(Number(cursor ?? 0) + 1),
    }));
    const result = await listAllWorking(listPage, 3);
    expect(result.truncated).toBe(true);
    expect(listPage).toHaveBeenCalledTimes(3 * STOP_BUCKETS.length);
  });

  it("treats a repeating cursor as truncated instead of looping", async () => {
    const listPage = vi.fn(async () => ({ runs: [{ id: "a", status: "RUNNING" }], nextCursor: "same" }));
    const result = await listAllWorking(listPage, 20);
    expect(result.truncated).toBe(true);
    expect(listPage.mock.calls.length).toBeLessThanOrEqual(3 * STOP_BUCKETS.length);
  });
});

describe("stopAllWorkingRuns", () => {
  it("finds and stops a run that is only waiting for approval", async () => {
    const server = fakeServer({ needs_approval: [{ id: "appr", status: "WAITING_APPROVAL" }] });
    const result = await stopAllWorkingRuns(server);
    expect(server.stopRun.mock.calls.map((c) => c[0])).toEqual(["appr"]);
    expect(result).toEqual({ found: 1, stopped: 1, failed: 0, alreadyDone: 0, remaining: 0, truncated: false });
  });

  it("stops paused (stuck bucket) and running runs across pages", async () => {
    const server = fakeServer({
      working: [{ id: "a", status: "RUNNING" }, { id: "b", status: "RUNNING" }, { id: "c", status: "RUNNING" }],
      stuck: [{ id: "d", status: "PAUSED" }],
    });
    const result = await stopAllWorkingRuns(server);
    expect(server.stopRun.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b", "c", "d"]);
    expect(result.remaining).toBe(0);
  });

  it("re-lists every bucket: a run still waiting for approval is reported as remaining", async () => {
    const server = fakeServer({ working: [{ id: "a", status: "RUNNING" }], needs_approval: [{ id: "b", status: "WAITING_APPROVAL" }] }, { stuck: ["b"] });
    const result = await stopAllWorkingRuns(server);
    expect(result.stopped).toBe(2);
    expect(result.remaining).toBe(1);
    expect(describeStopResult(result)).toEqual({ kind: "remaining", clean: false });
  });

  it("does not count a 404/409 stop as a failure; the re-list decides", async () => {
    const gone = Object.assign(new Error("gone"), { status: 409 });
    const server = fakeServer({ working: [{ id: "a", status: "RUNNING" }, { id: "b", status: "RUNNING" }] }, { fail: { b: gone } });
    // b is already finished server-side: it vanishes from the list even though stop answered 409.
    const stop = server.stopRun;
    server.stopRun = vi.fn(async (id: string) => {
      try { return await stop(id); } catch (e) { server.listPage.mockImplementation(async () => ({ runs: [], nextCursor: null })); throw e; }
    });
    const result = await stopAllWorkingRuns({ ...server, isAlreadyDone: (e) => (e as { status?: number }).status === 409 });
    expect(result.failed).toBe(0);
    expect(result.alreadyDone).toBe(1);
    expect(describeStopResult(result).clean).toBe(true);
  });

  it("counts any other stop error as a failure that is still listed as remaining", async () => {
    const server = fakeServer({ working: [{ id: "a", status: "RUNNING" }, { id: "boom", status: "RUNNING" }] }, { fail: { boom: new Error("500") } });
    const result = await stopAllWorkingRuns({ ...server, isAlreadyDone: () => false });
    expect(result).toMatchObject({ found: 2, stopped: 1, failed: 1, remaining: 1 });
  });

  it("flags a truncated listing", async () => {
    const listPage = vi.fn(async (_b: StopBucket, cursor: string | null) => ({
      runs: [{ id: `r${cursor ?? 0}`, status: "RUNNING" }],
      nextCursor: String(Number(cursor ?? 0) + 1),
    }));
    const result = await stopAllWorkingRuns({ listPage, stopRun: vi.fn(async () => ({})), maxPages: 2 });
    expect(result.truncated).toBe(true);
    expect(describeStopResult(result).clean).toBe(false);
  });

  it("does nothing when no run is working", async () => {
    const server = fakeServer({});
    const result = await stopAllWorkingRuns(server);
    expect(result).toEqual({ found: 0, stopped: 0, failed: 0, alreadyDone: 0, remaining: 0, truncated: false });
    expect(server.stopRun).not.toHaveBeenCalled();
    expect(describeStopResult(result)).toEqual({ kind: "none", clean: true });
  });

  it("propagates a list failure instead of reporting a false all-clear", async () => {
    await expect(
      stopAllWorkingRuns({ listPage: async () => { throw new Error("offline"); }, stopRun: vi.fn() }),
    ).rejects.toThrow("offline");
  });
});

describe("emergencyStopFlow (what the settings screen runs)", () => {
  it("cancelling the confirmation lists and stops nothing", async () => {
    const server = fakeServer({ working: [{ id: "a", status: "RUNNING" }] });
    const outcome = await emergencyStopFlow(async () => false, server);
    expect(outcome).toEqual({ cancelled: true });
    expect(server.listPage).not.toHaveBeenCalled();
    expect(server.stopRun).not.toHaveBeenCalled();
  });

  it("reports success only for a clean, paged, verified result", async () => {
    const clean = fakeServer({ working: [{ id: "a", status: "RUNNING" }, { id: "b", status: "RUNNING" }, { id: "c", status: "RUNNING" }] });
    const ok = await emergencyStopFlow(async () => true, clean);
    expect(ok).toMatchObject({ cancelled: false, outcome: { kind: "done", clean: true } });

    const dirty = fakeServer({ working: [{ id: "a", status: "RUNNING" }, { id: "b", status: "RUNNING" }, { id: "c", status: "RUNNING" }] }, { stuck: ["c"] });
    const bad = await emergencyStopFlow(async () => true, dirty);
    expect(bad).toMatchObject({ cancelled: false, outcome: { kind: "remaining", clean: false } });
  });
});
