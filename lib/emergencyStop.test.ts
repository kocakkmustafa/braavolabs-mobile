import { describe, expect, it, vi } from "vitest";
import { listAllWorking, stopAllWorkingRuns, type RunsPage } from "./emergencyStop";

/** Fake server: pages of `size`, a set of ids that are still working, stop removes unless stuck. */
function fakeServer(initial: string[], opts: { size?: number; stuck?: string[]; status?: string } = {}) {
  const size = opts.size ?? 2;
  const working = new Set(initial);
  const stuck = new Set(opts.stuck ?? []);
  const listPage = vi.fn(async (cursor: string | null): Promise<RunsPage> => {
    const ids = [...working];
    const start = cursor === null ? 0 : Number(cursor);
    const slice = ids.slice(start, start + size);
    const next = start + size < ids.length ? String(start + size) : null;
    return { runs: slice.map((id) => ({ id, status: opts.status ?? "RUNNING" })), nextCursor: next };
  });
  const stopRun = vi.fn(async (id: string) => {
    if (id === "boom") throw new Error("nope");
    if (!stuck.has(id)) working.delete(id);
    return { success: true };
  });
  return { listPage, stopRun };
}

describe("listAllWorking", () => {
  it("follows nextCursor across 2+ pages and keeps only stoppable runs", async () => {
    const pages: Record<string, RunsPage> = {
      first: { runs: [{ id: "a", status: "RUNNING" }, { id: "x", status: "COMPLETED" }], nextCursor: "c1" },
      c1: { runs: [{ id: "b", status: "waiting_approval" }, { id: "a", status: "RUNNING" }], nextCursor: "c2" },
      c2: { runs: [{ id: "c", status: "PAUSED" }, { id: "p", status: "PENDING" }], nextCursor: null },
    };
    const listPage = vi.fn(async (cursor: string | null) => pages[cursor ?? "first"]);
    expect(await listAllWorking(listPage)).toEqual({ ids: ["a", "b", "c"], truncated: false });
    expect(listPage.mock.calls.map((c) => c[0])).toEqual([null, "c1", "c2"]);
  });

  it("reports a truncated list when the page cap is hit", async () => {
    const listPage = vi.fn(async (cursor: string | null) => ({
      runs: [{ id: `r${cursor ?? 0}`, status: "RUNNING" }],
      nextCursor: String(Number(cursor ?? 0) + 1),
    }));
    const result = await listAllWorking(listPage, 3);
    expect(listPage).toHaveBeenCalledTimes(3);
    expect(result.truncated).toBe(true);
    expect(result.ids).toHaveLength(3);
  });

  it("treats a repeating cursor as truncated instead of looping", async () => {
    const listPage = vi.fn(async () => ({ runs: [{ id: "a", status: "RUNNING" }], nextCursor: "same" }));
    const result = await listAllWorking(listPage, 20);
    expect(result.truncated).toBe(true);
    expect(listPage.mock.calls.length).toBeLessThanOrEqual(3);
  });
});

describe("stopAllWorkingRuns", () => {
  it("stops runs on every page and verifies none remain", async () => {
    const server = fakeServer(["a", "b", "c", "d", "e"]);
    const result = await stopAllWorkingRuns(server);
    expect(server.stopRun.mock.calls.map((c) => c[0]).sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(result).toEqual({ found: 5, stopped: 5, failed: 0, remaining: 0, truncated: false });
  });

  it("reports runs that are still working after the stop pass, never silent success", async () => {
    const server = fakeServer(["a", "b", "c"], { stuck: ["c"] });
    const result = await stopAllWorkingRuns(server);
    expect(result.stopped).toBe(3);
    expect(result.remaining).toBe(1);
  });

  it("counts a failed stop and still lists it as remaining", async () => {
    const server = fakeServer(["a", "boom"]);
    const result = await stopAllWorkingRuns(server);
    expect(result).toMatchObject({ found: 2, stopped: 1, failed: 1, remaining: 1 });
  });

  it("flags a truncated listing", async () => {
    const listPage = vi.fn(async (cursor: string | null) => ({
      runs: [{ id: `r${cursor ?? 0}`, status: "RUNNING" }],
      nextCursor: String(Number(cursor ?? 0) + 1),
    }));
    const result = await stopAllWorkingRuns({ listPage, stopRun: vi.fn(async () => ({})), maxPages: 2 });
    expect(result.truncated).toBe(true);
  });

  it("does nothing when no run is working", async () => {
    const stopRun = vi.fn();
    const result = await stopAllWorkingRuns({ listPage: async () => ({ runs: [], nextCursor: null }), stopRun });
    expect(result).toEqual({ found: 0, stopped: 0, failed: 0, remaining: 0, truncated: false });
    expect(stopRun).not.toHaveBeenCalled();
  });

  it("propagates a list failure instead of reporting a false all-clear", async () => {
    await expect(
      stopAllWorkingRuns({ listPage: async () => { throw new Error("offline"); }, stopRun: vi.fn() }),
    ).rejects.toThrow("offline");
  });
});
