import { describe, expect, it, vi } from "vitest";
import { createLockFeed, LOCK_STATUS } from "./lockStatus";

function fixture() {
  const bridge = { publishChecked: vi.fn(), clear: vi.fn() };
  let current = true;
  const notify = vi.fn();
  const feed = createLockFeed(bridge, () => current, notify);
  const sample = { active: 2, pending: 3, started: 100, token: "secret", title: "private" };
  const update = (row: typeof sample | null = sample, now = 110) => feed.update(row, now, "runs", "pending");
  return { feed, bridge, notify, sample, update, retire: () => { current = false; } };
}

describe("MOB-11 lock screen feed", () => {
  it("is disabled by default, requires opt-in and sends only current counts and interface labels", () => {
    expect(LOCK_STATUS).toBe(false);
    const { feed, bridge, update, sample } = fixture();
    update();
    expect(bridge.publishChecked).not.toHaveBeenCalled();
    feed.enable(100);
    update();
    bridge.publishChecked.mock.calls[0][5](true);
    update({ ...sample, active: 1, started: 120 }, 121);
    expect(bridge.publishChecked.mock.calls.map(args => args.slice(0, 5))).toEqual([[2, 3, "runs", "pending", true], [1, 3, "runs", "pending", false]]);
    feed.stop();
    update();
    expect(bridge.clear).toHaveBeenCalled();
    expect(bridge.publishChecked).toHaveBeenCalledTimes(2);
  });

  it.each([false, undefined, "true"])("resets after an unconfirmed start (%s) without retry", result => {
    const { feed, update, bridge, notify } = fixture();
    feed.enable(100);
    update();
    bridge.publishChecked.mock.calls[0][5](result);
    expect(notify).toHaveBeenLastCalledWith("denied");
    update();
    expect(bridge.publishChecked).toHaveBeenCalledTimes(1);
  });

  it("ignores retired callbacks and stops on a later dismissal", () => {
    const { feed, update, bridge, notify } = fixture();
    feed.enable(100);
    update();
    feed.stop();
    feed.enable(100);
    update();
    bridge.publishChecked.mock.calls[1][5](true);
    bridge.publishChecked.mock.calls[0][5](false);
    expect(notify).toHaveBeenLastCalledWith("active");
    update();
    bridge.publishChecked.mock.calls[2][5](false);
    expect(notify).toHaveBeenLastCalledWith("denied");
    expect(bridge.clear).toHaveBeenCalledTimes(2);
  });

  it("handles a missing response and ignores a late success", () => {
    vi.useFakeTimers();
    try {
      const { feed, update, bridge, notify } = fixture();
      feed.enable(100);
      update();
      vi.advanceTimersByTime(15_000);
      update();
      expect(bridge.publishChecked).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(15_000);
      bridge.publishChecked.mock.calls[0][5](true);
      expect(notify).toHaveBeenLastCalledWith("denied");
    } finally { vi.useRealTimers(); }
  });

  it.each([{ active: -1 }, { pending: NaN }, { active: 0.1 }, { started: 99 }, { started: 111 }, { active: 0, pending: 0 }])("rejects invalid or inactive snapshots %#", change => {
    const { feed, bridge, update, sample } = fixture();
    feed.enable(100);
    update({ ...sample, ...change });
    expect(bridge.publishChecked).not.toHaveBeenCalled();
  });

  it.each(["offline", "owner", "old", "blur"])("clears previous data on %s and never restarts by polling", reason => {
    const { feed, bridge, update, retire, sample } = fixture();
    feed.enable(100);
    update();
    if (reason === "owner") retire();
    if (reason === "blur") feed.stop();
    update(reason === "offline" ? null : sample, reason === "old" ? 60_000 : 115);
    update({ ...sample, started: 130 }, 131);
    expect(bridge.clear).toHaveBeenCalled();
    expect(bridge.publishChecked).toHaveBeenCalledTimes(1);
  });
});

it("MOB-13 shares only a pending count with the separate opt-in and clears on cancellation", () => {
  const bridge = { publishChecked: vi.fn(), clear: vi.fn() };
  const feed = createLockFeed(bridge, () => true, vi.fn(), "shortcut");
  const sample = { active: 42, pending: 0, started: 11 };
  feed.update(sample, 12, "private", "private");
  expect(bridge.publishChecked).not.toHaveBeenCalled();
  feed.enable(10);
  feed.update(sample, 12, "private", "private");
  expect(bridge.publishChecked).toHaveBeenCalledExactlyOnceWith(0, 0, "", "", true, expect.any(Function));
  feed.stop();
  feed.update(sample, 12, "private", "private");
  expect(bridge.clear).toHaveBeenCalledOnce();
  expect(bridge.publishChecked).toHaveBeenCalledOnce();
});

describe("MOB-11 the iPhone cannot say now", () => {
  function setup() {
    const bridge = { publishChecked: vi.fn(), clear: vi.fn() };
    let phase = "active";
    const notify = vi.fn();
    const feed = createLockFeed(bridge, () => phase === "active", notify, "lock", () => phase !== "active");
    feed.enable(10);
    const publish = (at: number) => feed.update({ active: 2, pending: 3, started: at }, at, "runs", "pending");
    publish(11);
    return { bridge, notify, publish, answer: (n: number, ok: boolean | null) => bridge.publishChecked.mock.calls[n][5](ok), leave: () => { phase = "inactive"; } };
  }

  it.each([true, false])("a publish that iOS did not take because the app was leaving keeps the display (%s)", left => {
    const { bridge, notify, publish, answer, leave } = setup();
    answer(0, true);
    publish(20);
    if (left) leave();
    answer(1, null);
    expect(notify).toHaveBeenLastCalledWith("active");
    expect(bridge.clear).not.toHaveBeenCalled();
  });

  it("without a display there is nothing to keep", () => {
    const { bridge, notify, answer, leave } = setup();
    leave();
    answer(0, null);
    expect(notify).toHaveBeenLastCalledWith("denied");
    expect(bridge.clear).toHaveBeenCalledOnce();
  });

  it.each([["leaving", 0], ["in front", 1]])("a publish without any answer, %s", (where, cleared) => {
    vi.useFakeTimers();
    try {
      const { bridge, publish, answer, leave } = setup();
      answer(0, true);
      publish(20);
      if (where === "leaving") leave();
      vi.advanceTimersByTime(25_000);
      expect(bridge.clear).toHaveBeenCalledTimes(cleared);
    } finally { vi.useRealTimers(); }
  });

  it("only a development build says why a display ended, without a number", () => {
    const said = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      for (const dev of [false, true]) {
        vi.stubGlobal("__DEV__", dev);
        const { answer } = setup();
        answer(0, false);
      }
      expect(said.mock.calls).toEqual([["[lock status] ended: not confirmed"]]);
    } finally { said.mockRestore(); vi.unstubAllGlobals(); }
  });
});

describe("MOB-11 transition refresh", () => {
  function setup(ticket: string | null = "activity") {
    const bridge = {
      publishChecked: vi.fn(), clear: vi.fn(), cancelRefreshV1: vi.fn(),
      beginRefreshV1: vi.fn(cb => cb(ticket)), refreshV1: vi.fn(),
    };
    const notify = vi.fn();
    const feed = createLockFeed(bridge, () => true, notify);
    feed.enable(10);
    feed.update({ active: 2, pending: 3, started: 11 }, 12, "runs", "pending");
    const read = vi.fn(async (_signal: AbortSignal) => ({ active: 1, pending: 4, title: "private" }));
    feed.background(() => true, read);
    expect(read).not.toHaveBeenCalled();
    bridge.publishChecked.mock.calls[0][5](true);
    return { bridge, feed, read, notify };
  }

  it("updates once with counts only and handles native resume without denial", async () => {
    const { feed, bridge, read, notify } = setup();
    feed.background(() => true, read);
    feed.background(() => true, read);
    await Promise.resolve();
    expect(bridge.refreshV1).toHaveBeenCalledExactlyOnceWith("activity", 1, 4, expect.any(Function));
    bridge.refreshV1.mock.calls[0][3](null);
    expect(notify).toHaveBeenLastCalledWith("active");
    expect(bridge.clear).not.toHaveBeenCalled();
  });

  it.each(["stop", "resume", "owner", "empty", "expired", "offline", "rejected", "denied"])("handles %s", async reason => {
    vi.useFakeTimers();
    try {
      const { feed, bridge, read, notify } = setup(reason === "denied" ? "" : "activity");
      let eligible = true;
      if (reason === "offline") read.mockRejectedValueOnce(new Error());
      if (reason === "empty") read.mockResolvedValueOnce({ active: 0, pending: 0, title: "" });
      feed.background(() => eligible, read);
      if (reason === "owner") eligible = false;
      if (reason === "stop") feed.stop();
      if (reason === "resume") feed.cancelRefresh();
      if (reason === "expired") vi.advanceTimersByTime(15000);
      await Promise.resolve();
      if (reason === "rejected") bridge.refreshV1.mock.calls[0][3](false);
      else expect(bridge.refreshV1).not.toHaveBeenCalled();
      if (reason === "denied") expect(read).not.toHaveBeenCalled();
      else expect(read.mock.calls[0][0].aborted).toBe(true);
      expect(bridge.clear).toHaveBeenCalledTimes(["resume", "expired"].includes(reason) ? 0 : 1);
      expect(notify).toHaveBeenLastCalledWith(["resume", "stop", "expired"].includes(reason) ? "active" : reason === "empty" ? "off" : "denied");
    } finally { vi.useRealTimers(); }
  });
});
