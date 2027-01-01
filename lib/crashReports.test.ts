import { beforeEach, expect, it, vi } from "vitest";
import { followCrashConsent } from "./crashReports";

const h = vi.hoisted(() => ({
  allow: vi.fn(async (_yes: boolean) => {}),
  purge: vi.fn(),
  listeners: [] as (() => void)[],
  state: { token: null as string | null, user: null as { id: string } | null, crashReportsBy: null as string | null, crashReportsStale: false },
}));
vi.mock("./observability", () => ({ setCrashReportsAllowed: h.allow }));
vi.mock("./storedCrashReports", () => ({ deleteStoredCrashReports: h.purge }));
vi.mock("./store", () => ({
  useAppStore: {
    getState: () => h.state,
    setState: (next: object) => { Object.assign(h.state, next); h.listeners.forEach(fn => fn()); },
    subscribe: (fn: () => void) => { h.listeners.push(fn); return () => {}; },
  },
}));

beforeEach(() => { h.allow.mockClear(); h.purge.mockReset(); h.listeners.length = 0; h.state = { token: null, user: null, crashReportsBy: null, crashReportsStale: false }; });

function says(state: Partial<typeof h.state>) {
  Object.assign(h.state, state);
  h.listeners.forEach(fn => fn());
  return h.allow.mock.lastCall![0];
}

it("is off until the signed-in person says yes, and off again when they take it back", () => {
  followCrashConsent();
  expect(h.allow.mock.lastCall![0]).toBe(false);
  expect(says({ token: "t", user: { id: "a" } })).toBe(false);
  expect(says({ crashReportsBy: "a" })).toBe(true);
  expect(says({ crashReportsBy: null })).toBe(false);
});

it("never carries one person's yes to another, or past sign-out", () => {
  followCrashConsent();
  says({ token: "t", user: { id: "a" }, crashReportsBy: "a" });
  expect(says({ user: { id: "b" } })).toBe(false);
  expect(says({ token: null, user: null })).toBe(false);
  expect(says({ token: "t", user: { id: "a" } })).toBe(true);
});

const settled = () => new Promise(resolve => setTimeout(resolve, 0));

it.each([["yes", "a"], ["no", null]] as const)(
  "deletes what the phone already holds before anything starts after a %s", async (_, by) => {
    followCrashConsent();
    says({ token: "t", user: { id: "a" } });
    h.allow.mockClear();
    says({ crashReportsBy: by, crashReportsStale: true });
    expect(h.allow.mock.calls).toEqual([[false]]);
    await settled();
    expect(h.purge).toHaveBeenCalledTimes(1);
    expect(h.state.crashReportsStale).toBe(false);
    expect(h.allow.mock.lastCall![0]).toBe(by === "a");
    expect(h.allow.mock.invocationCallOrder[0]).toBeLessThan(h.purge.mock.invocationCallOrder[0]);
  });

it("starts nothing when the stored reports could not be deleted", async () => {
  followCrashConsent();
  h.purge.mockImplementation(() => { throw new Error("busy"); });
  says({ token: "t", user: { id: "a" }, crashReportsBy: "a", crashReportsStale: true });
  await settled();
  expect(h.allow).not.toHaveBeenCalledWith(true);
  expect(h.state.crashReportsStale).toBe(true);
});
