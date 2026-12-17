import { describe, expect, it, vi } from "vitest";
import { createLockFeed, LOCK_STATUS } from "./lockStatus";

function fixture() {
  const bridge = { publish: vi.fn(), clear: vi.fn() };
  let current = true;
  const feed = createLockFeed(bridge, () => current);
  const sample = { active: 2, pending: 3, started: 100, token: "secret", title: "private" };
  const update = (row: typeof sample | null = sample, now = 110) => feed.update(row, now, "runs", "pending");
  return { feed, bridge, sample, update, retire: () => { current = false; } };
}

describe("MOB-11 lock screen feed", () => {
  it("is disabled by default, requires opt-in and sends only current counts and interface labels", () => {
    expect(LOCK_STATUS).toBe(false);
    const { feed, bridge, update, sample } = fixture();
    update();
    expect(bridge.publish).not.toHaveBeenCalled();
    feed.enable(100);
    update();
    update({ ...sample, active: 1, started: 120 }, 121);
    expect(bridge.publish.mock.calls).toEqual([[2, 3, "runs", "pending", true], [1, 3, "runs", "pending", false]]);
    feed.stop();
    update();
    expect(bridge.clear).toHaveBeenCalled();
    expect(bridge.publish).toHaveBeenCalledTimes(2);
  });

  it.each([{ active: -1 }, { pending: NaN }, { active: 0.1 }, { started: 99 }, { started: 111 }, { active: 0, pending: 0 }])("rejects invalid or inactive snapshots %#", change => {
    const { feed, bridge, update, sample } = fixture();
    feed.enable(100);
    update({ ...sample, ...change });
    expect(bridge.publish).not.toHaveBeenCalled();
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
    expect(bridge.publish).toHaveBeenCalledTimes(1);
  });
});
