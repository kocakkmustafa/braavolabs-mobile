import { expect, it, vi } from "vitest";
import { receiveDraft, SHARE_DRAFT } from "./shareDraft";

function fixture() {
  let current = true;
  const apply = vi.fn(), show = vi.fn();
  const port = { arm: vi.fn(), take: vi.fn(), cancel: vi.fn() };
  const flow = receiveDraft(port, () => current, apply, show);
  return { ...flow, port, apply, show, leave: () => { current = false; } };
}

it("MOB-13 is off and requires explicit receive and separate single import", () => {
  expect(SHARE_DRAFT).toBe(false);
  const f = fixture();
  f.take();
  expect(f.port.arm).not.toHaveBeenCalled();
  f.arm(); f.arm();
  expect(f.port.arm).toHaveBeenCalledOnce();
  f.port.arm.mock.calls[0][0]("one");
  expect(f.port.take).not.toHaveBeenCalled();
  f.take(); f.take();
  expect(f.port.take).toHaveBeenCalledOnce();
  f.port.take.mock.calls[0][1]("draft");
  f.port.take.mock.calls[0][1]("again");
  f.take();
  expect(f.apply).toHaveBeenCalledExactlyOnceWith("draft");
  expect(JSON.stringify(f.show.mock.calls)).not.toContain("draft");
});

it.each(["cancel", "owner", "expiry", "late arm", "replacement"])("drops stale content on %s", reason => {
  vi.useFakeTimers();
  try {
    const f = fixture();
    f.arm();
    if (reason === "late arm") f.cancel();
    f.port.arm.mock.calls[0][0]("one");
    f.take();
    if (reason === "owner") f.leave();
    if (reason === "expiry") vi.setSystemTime(Date.now() + 120000);
    if (reason === "cancel" || reason === "replacement") f.cancel();
    if (reason === "replacement") f.arm();
    f.port.take.mock.calls[0]?.[1]("private");
    expect(f.port.cancel).toHaveBeenCalledWith("one");
    expect(f.apply).not.toHaveBeenCalled();
    f.cancel();
  } finally { vi.useRealTimers(); }
});

it.each(["", " ", "a".repeat(4001), "bad\0"])("rejects empty or invalid content %#", value => {
  const f = fixture();
  f.arm(); f.port.arm.mock.calls[0][0]("one");
  f.take(); f.port.take.mock.calls[0][1](value);
  expect(f.apply).not.toHaveBeenCalled();
});
