import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  chatMotion,
  companionMotion,
  companionMotionStatus,
  createBrandMotionPlayer,
  motionFrame,
  motionSequence,
  runMotion,
  shouldAnimateMotion,
  startBrandMotion,
  type BrandMotionState,
} from "./brandMotion";
import { useReducedMotion } from "./useReducedMotion";

// Exercise the native preference boundary in node; this is not device proof.
const reducedHook = vi.hoisted(() => ({
  initial: undefined as boolean | undefined,
  value: undefined as boolean | undefined,
  pref: false,
  effect: undefined as (() => (() => void) | void) | undefined,
  event: undefined as ((value: boolean) => void) | undefined,
  query: vi.fn<() => Promise<boolean>>(),
  setValue: vi.fn<(value: boolean) => void>(),
  remove: vi.fn(),
}));
vi.mock("react", () => ({
  useState: (initial: boolean) => {
    reducedHook.initial = initial;
    return [reducedHook.value ?? initial, reducedHook.setValue];
  },
  useEffect: (effect: () => (() => void) | void) => { reducedHook.effect = effect; },
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: {
    isReduceMotionEnabled: reducedHook.query,
    addEventListener: (_name: string, event: (value: boolean) => void) => {
      reducedHook.event = event;
      return { remove: reducedHook.remove };
    },
  },
}));
vi.mock("./store", () => ({ useAppStore: () => reducedHook.pref }));

describe("safe OS reduced-motion initialization", () => {
  beforeEach(() => {
    reducedHook.initial = undefined;
    reducedHook.value = undefined;
    reducedHook.pref = false;
    reducedHook.effect = undefined;
    reducedHook.event = undefined;
    reducedHook.query.mockReset();
    reducedHook.setValue.mockReset().mockImplementation((value) => { reducedHook.value = value; });
    reducedHook.remove.mockReset();
  });

  it("holds still until a successful OS query resolves", async () => {
    reducedHook.query.mockResolvedValue(false);
    expect(useReducedMotion()).toBe(true);
    expect(reducedHook.initial).toBe(true);
    reducedHook.effect!();
    await Promise.resolve();
    expect(reducedHook.setValue).toHaveBeenCalledWith(false);
    expect(useReducedMotion()).toBe(false);
  });

  it("keeps motion reduced on a failed query", async () => {
    reducedHook.query.mockRejectedValue(new Error("native query unavailable"));
    useReducedMotion();
    reducedHook.effect!();
    await Promise.resolve();
    await Promise.resolve();
    expect(reducedHook.setValue).toHaveBeenLastCalledWith(true);
  });

  it("keeps a newer live event ahead of the stale query", async () => {
    let resolve!: (value: boolean) => void;
    reducedHook.query.mockImplementation(() => new Promise((finish) => { resolve = finish; }));
    useReducedMotion();
    reducedHook.effect!();
    reducedHook.event!(true);
    resolve(false);
    await Promise.resolve();
    expect(reducedHook.setValue).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("does not override a live event when the older query fails", async () => {
    let reject!: (reason: Error) => void;
    reducedHook.query.mockImplementation(() => new Promise((_finish, fail) => { reject = fail; }));
    useReducedMotion();
    reducedHook.effect!();
    reducedHook.event!(false);
    reject(new Error("stale failure"));
    await Promise.resolve();
    await Promise.resolve();
    expect(reducedHook.setValue).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("removes the listener and ignores query/event callbacks after unmount", async () => {
    let resolve!: (value: boolean) => void;
    reducedHook.query.mockImplementation(() => new Promise((finish) => { resolve = finish; }));
    useReducedMotion();
    const cleanup = reducedHook.effect!();
    cleanup!();
    resolve(false);
    reducedHook.event!(false);
    await Promise.resolve();
    expect(reducedHook.remove).toHaveBeenCalledOnce();
    expect(reducedHook.setValue).not.toHaveBeenCalled();
  });

  it("lets the device preference reduce motion but never override the OS", () => {
    reducedHook.value = false;
    reducedHook.pref = true;
    expect(useReducedMotion()).toBe(true);
    reducedHook.value = true;
    reducedHook.pref = false;
    expect(useReducedMotion()).toBe(true);
  });
});

describe("real product state mapping", () => {
  it("distinguishes working from queued, paused and unknown runs", () => {
    expect(runMotion("RUNNING")).toBe("thinking");
    for (const state of ["PENDING", "PAUSED", "unknown", undefined]) {
      expect(runMotion(state)).toBe("idle");
    }
  });

  it("keeps terminal results ahead of stale pending approvals", () => {
    expect(runMotion("COMPLETED", true)).toBe("success");
    expect(runMotion("FAILED", true)).toBe("error");
    expect(runMotion("CANCELLED", true)).toBe("idle");
    expect(runMotion("ROLLED_BACK", true)).toBe("idle");
    expect(runMotion("RUNNING", true, true)).toBe("error");
    expect(runMotion("RUNNING", true)).toBe("attention");
    expect(runMotion("WAITING_APPROVAL")).toBe("attention");
    expect(runMotion("PENDING", true)).toBe("idle");
    expect(runMotion("PAUSED", true)).toBe("idle");
    expect(runMotion(undefined, true)).toBe("idle");
  });

  it("uses known companion state without assuming ended means success", () => {
    expect(companionMotion("running", false)).toBe("thinking");
    expect(companionMotion("idle", false)).toBe("idle");
    expect(companionMotion("running", true)).toBe("idle");
    expect(companionMotion("ended", false)).toBe("idle");
    expect(companionMotion(undefined, false)).toBe("idle");
    expect(companionMotion("unknown", false)).toBe("idle");
  });

  it("does not mistake historical relay approval requests for unresolved decisions", () => {
    const base = { sessionId: "session-1", ts: "2026-09-07T00:00:00Z" };
    const request = { ...base, seq: 2, type: "approval-request" as const, actionId: "action-1", kind: "command", dialogText: "Allow command?" };
    // A desktop decision does not update the phone's local decidedActionIds.
    // Only authoritative status events may drive this visual; audit text and
    // an append-only historical request provide no current pending signal.
    const history = [
      { ...base, seq: 1, type: "status" as const, state: "running" as const },
      request,
      { ...base, seq: 3, type: "audit" as const, summary: "A previous action needed approval" },
    ];
    expect(companionMotion(companionMotionStatus(history), false)).toBe("thinking");
    expect(companionMotion(companionMotionStatus([request], "idle"), false)).toBe("idle");
    expect(companionMotion(companionMotionStatus([request]), false)).toBe("idle");
    expect(companionMotion(companionMotionStatus([
      ...history, { ...base, seq: 4, type: "status", state: "idle" },
    ]), false)).toBe("idle");
    expect(companionMotion(companionMotionStatus(history), true)).toBe("idle");
  });

  it("celebrates only the current request's usable assistant response", () => {
    expect(chatMotion(false, null)).toBe("idle");
    expect(chatMotion(true, null)).toBe("thinking");
    expect(chatMotion(false, { role: "assistant", text: " Done " })).toBe("success");
    expect(chatMotion(false, { role: "assistant", text: "   " })).toBe("error");
    expect(chatMotion(false, { role: "error", text: "No answer" })).toBe("error");
    expect(chatMotion(false, { role: "user", text: "Question" })).toBe("idle");
  });
});

describe("approved finite gesture playback", () => {
  afterEach(() => vi.useRealTimers());

  it("uses only the approved cells and delays", () => {
    const approved: Record<BrandMotionState, { frames: number[]; delays: number[] }> = {
      idle: { frames: [0], delays: [] },
      thinking: { frames: [0, 2, 3], delays: [450, 220] },
      success: { frames: [4, 5, 6, 7], delays: [420, 160, 240] },
      attention: { frames: [8, 10, 11], delays: [450, 240] },
      error: { frames: [0], delays: [] },
    };
    for (const state of Object.keys(approved) as BrandMotionState[]) {
      expect(motionSequence(state)).toEqual(approved[state]);
      for (let elapsed = 0; elapsed <= 1800; elapsed += 10) {
        const frame = motionFrame(state, elapsed, true);
        expect(approved[state].frames).toContain(frame);
        expect([1, 9]).not.toContain(frame);
      }
      expect(motionFrame(state, 0, false)).toBe(approved[state].frames.at(-1));
    }
  });

  it("plays once with at most one timeout then holds the final pose", () => {
    vi.useFakeTimers();
    const render = vi.fn();
    const stop = startBrandMotion("thinking", true, render);
    expect(render).toHaveBeenLastCalledWith(0);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(449);
    expect(render).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(render).toHaveBeenLastCalledWith(2);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(220);
    expect(render.mock.calls.map(([frame]) => frame)).toEqual([0, 2, 3]);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(render).toHaveBeenCalledTimes(3);
    stop();
    stop();
  });

  it("stops obsolete playback before state changes, background or unmount", () => {
    vi.useFakeTimers();
    const render = vi.fn();
    const stop = startBrandMotion("success", true, render);
    vi.advanceTimersByTime(420);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    startBrandMotion("error", false, render);
    vi.advanceTimersByTime(10_000);
    expect(render.mock.calls.map(([frame]) => frame)).toEqual([4, 5, 0]);
  });

  it("requires foreground, focus and motion permission; reduced holds final pose", () => {
    vi.useFakeTimers();
    expect(shouldAnimateMotion(false, "active", true)).toBe(true);
    expect(shouldAnimateMotion(true, "active", true)).toBe(false);
    expect(shouldAnimateMotion(false, "background", true)).toBe(false);
    expect(shouldAnimateMotion(false, "inactive", true)).toBe(false);
    expect(shouldAnimateMotion(false, null, true)).toBe(false);
    expect(shouldAnimateMotion(false, "active", false)).toBe(false);
    const render = vi.fn();
    startBrandMotion("attention", false, render);
    expect(render).toHaveBeenCalledExactlyOnceWith(11);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never replays interrupted success on foreground, focus or motion re-enable", () => {
    vi.useFakeTimers();
    const render = vi.fn();
    const player = createBrandMotionPlayer(render);
    player.update("success", true);
    vi.advanceTimersByTime(420);
    expect(render.mock.calls).toEqual([["success", 4], ["success", 5]]);
    player.update("success", false);
    expect(vi.getTimerCount()).toBe(0);
    player.update("success", true);
    vi.advanceTimersByTime(10_000);
    expect(render.mock.calls.slice(2)).toEqual([["success", 7], ["success", 7]]);
    expect(vi.getTimerCount()).toBe(0);

    player.update("thinking", true);
    vi.advanceTimersByTime(670);
    player.update("success", true);
    expect(render).toHaveBeenLastCalledWith("success", 4);
    vi.advanceTimersByTime(820);
    expect(render).toHaveBeenLastCalledWith("success", 7);
    player.stop();
    player.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps changes received while hidden at their semantic final pose", () => {
    vi.useFakeTimers();
    const render = vi.fn();
    const player = createBrandMotionPlayer(render);
    player.update("thinking", false);
    player.update("success", false);
    player.update("success", true);
    vi.advanceTimersByTime(10_000);
    expect(render.mock.calls).toEqual([["thinking", 3], ["success", 7], ["success", 7]]);
    expect(vi.getTimerCount()).toBe(0);
    player.update("attention", true);
    expect(vi.getTimerCount()).toBe(1);
    player.stop();
    vi.advanceTimersByTime(10_000);
    expect(render).toHaveBeenLastCalledWith("attention", 8);
    expect(vi.getTimerCount()).toBe(0);
  });
});
