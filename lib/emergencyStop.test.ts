import { describe, expect, it, vi } from "vitest";
import { stopAllWorkingRuns } from "./emergencyStop";

describe("stopAllWorkingRuns", () => {
  it("stops only stoppable runs, once each, and counts failures", async () => {
    const stopRun = vi.fn(async (id: string) => {
      if (id === "c") throw new Error("nope");
      return { success: true };
    });
    const result = await stopAllWorkingRuns({
      listWorking: async () => [
        { id: "a", status: "RUNNING" },
        { id: "a", status: "RUNNING" },
        { id: "b", status: "waiting_approval" },
        { id: "c", status: "PAUSED" },
        { id: "d", status: "PENDING" },
        { id: "e", status: "COMPLETED" },
      ],
      stopRun,
    });
    expect(stopRun.mock.calls.map((c) => c[0])).toEqual(["a", "b", "c"]);
    expect(result).toEqual({ found: 3, stopped: 2, failed: 1 });
  });

  it("does nothing when no run is working", async () => {
    const stopRun = vi.fn();
    expect(await stopAllWorkingRuns({ listWorking: async () => [], stopRun })).toEqual({ found: 0, stopped: 0, failed: 0 });
    expect(stopRun).not.toHaveBeenCalled();
  });

  it("propagates a list failure instead of reporting a false all-clear", async () => {
    await expect(stopAllWorkingRuns({ listWorking: async () => { throw new Error("offline"); }, stopRun: vi.fn() })).rejects.toThrow("offline");
  });
});
