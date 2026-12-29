import { beforeEach, expect, it, vi } from "vitest";
import { followCrashConsent } from "./crashReports";

const h = vi.hoisted(() => ({
  allow: vi.fn(async (_yes: boolean) => {}),
  listeners: [] as (() => void)[],
  state: { token: null as string | null, user: null as { id: string } | null, crashReportsBy: null as string | null },
}));
vi.mock("./observability", () => ({ setCrashReportsAllowed: h.allow }));
vi.mock("./store", () => ({
  useAppStore: { getState: () => h.state, subscribe: (fn: () => void) => { h.listeners.push(fn); return () => {}; } },
}));

beforeEach(() => { h.allow.mockClear(); h.listeners.length = 0; h.state = { token: null, user: null, crashReportsBy: null }; });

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
