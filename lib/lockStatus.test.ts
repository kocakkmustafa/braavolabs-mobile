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

it("MOB-12 accepts real zero counts on Watch only and isolates consent and revocation", () => {
  const lock = fixture();
  const watch = { publishChecked: vi.fn(), clear: vi.fn() };
  const feed = createLockFeed(watch, () => true, vi.fn(), "watch");
  lock.feed.enable(100);
  const idle = { active: 0, pending: 0, started: 110 };
  feed.update(idle, 111, "a", "b");
  expect(watch.publishChecked).not.toHaveBeenCalled();
  feed.enable(105);
  feed.update(idle, 111, "a", "b");
  expect(watch.publishChecked).toHaveBeenCalledExactlyOnceWith(0, 0, "a", "b", true, expect.any(Function));
  feed.stop();
  expect(lock.bridge.clear).not.toHaveBeenCalled();
  lock.update();
  expect(lock.bridge.publishChecked).toHaveBeenCalledOnce();
  lock.feed.stop();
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
