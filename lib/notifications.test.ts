import { describe, it, expect, vi } from "vitest";

// Per vitest.config.ts: this tier is pure-logic in a node env, so any module
// reaching react-native/expo must have that edge mocked. resolveNotificationRoute
// itself is pure — it touches none of these — but notifications.ts imports them
// at module scope, and Expo's async-require setup throws on a missing __DEV__.
vi.mock("expo-notifications", () => ({
  // notifications.ts calls this at MODULE scope, so the mock must provide it
  // for the import to succeed at all.
  setNotificationHandler: vi.fn(),
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  getExpoPushTokenAsync: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  addNotificationResponseReceivedListener: vi.fn(),
  addNotificationReceivedListener: vi.fn(),
  AndroidImportance: { DEFAULT: 3 },
}));
vi.mock("expo-device", () => ({ isDevice: true }));
vi.mock("expo-constants", () => ({ default: { expoConfig: {} } }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("./api", () => ({ apiFetch: vi.fn() }));
vi.mock("./observability", () => ({ captureException: vi.fn() }));
vi.mock("./i18n", () => ({ t: (key: string) => key }));

import { resolveNotificationRoute } from "./notifications";

/**
 * BR-P1-003 — push deep-link routing (roadmap: "Push deep link, expired
 * approval, stale run ve offline states testleri yaz").
 *
 * This function had NO tests, despite taking input straight off a push
 * payload — i.e. attacker-influenceable if a notification is ever spoofed or a
 * backend field is mistyped — and turning it into a router path.
 *
 * To be straight about what these prove: the implementation is already correct
 * (verified empirically, including that JS `$` does NOT match before a trailing
 * newline the way Python's does, so "abc\\n" is rejected). These pin that
 * behaviour so a later "loosen the id pattern a bit" cannot quietly reintroduce
 * path injection.
 */
describe("resolveNotificationRoute — happy paths", () => {
  it("routes each known kind", () => {
    expect(resolveNotificationRoute({ kind: "approval" })).toBe("/(tabs)/approvals");
    expect(resolveNotificationRoute({ kind: "risk" })).toBe("/risks");
    expect(resolveNotificationRoute({ kind: "draft" })).toBe("/drafts");
    expect(resolveNotificationRoute({ kind: "run", id: "run_123" })).toBe("/runs/run_123");
    expect(resolveNotificationRoute({ kind: "company", id: "co-1" })).toBe("/companies/co-1");
  });

  it("falls back to the list when an id-bearing kind has no id", () => {
    expect(resolveNotificationRoute({ kind: "run" })).toBe("/(tabs)/workflows");
    expect(resolveNotificationRoute({ kind: "company" })).toBe("/(tabs)/companies");
  });
});

describe("resolveNotificationRoute — refuses to build a route it should not", () => {
  it("returns null for an unknown or missing kind", () => {
    expect(resolveNotificationRoute({ kind: "totally-made-up" })).toBeNull();
    expect(resolveNotificationRoute({})).toBeNull();
    expect(resolveNotificationRoute(undefined)).toBeNull();
  });

  it("does NOT interpolate a path-traversal id — it falls back to the list", () => {
    // The failure this prevents: a payload id of "../../settings" turning into
    // "/runs/../../settings" and navigating somewhere the push never named.
    for (const evil of ["../../evil", "..%2F..%2Fevil", "/evil", "a/b", "."]) {
      expect(resolveNotificationRoute({ kind: "run", id: evil })).toBe("/(tabs)/workflows");
      expect(resolveNotificationRoute({ kind: "company", id: evil })).toBe("/(tabs)/companies");
    }
  });

  it("rejects an id carrying a URL or a scheme", () => {
    for (const evil of ["https://evil.test", "javascript:alert(1)", "//evil.test"]) {
      expect(resolveNotificationRoute({ kind: "run", id: evil })).toBe("/(tabs)/workflows");
    }
  });

  it("rejects whitespace and control characters, including a TRAILING NEWLINE", () => {
    // Worth pinning explicitly: in Python `$` matches before a final newline,
    // so the same pattern would accept "run_1\n" there. JS does not — and a
    // future port or a regex tweak could silently change that.
    for (const evil of ["run 1", "run\n1", "run_1\n", "run_1\r\n", "\trun"]) {
      expect(resolveNotificationRoute({ kind: "run", id: evil })).toBe("/(tabs)/workflows");
    }
  });

  it("rejects an over-long id", () => {
    expect(resolveNotificationRoute({ kind: "run", id: "a".repeat(65) })).toBe("/(tabs)/workflows");
    expect(resolveNotificationRoute({ kind: "run", id: "a".repeat(64) })).toBe(`/runs/${"a".repeat(64)}`);
  });

  it("rejects a non-string id rather than coercing it", () => {
    for (const bad of [123, null, {}, [], true]) {
      expect(resolveNotificationRoute({ kind: "run", id: bad as unknown })).toBe("/(tabs)/workflows");
    }
  });

  it("rejects an empty id", () => {
    expect(resolveNotificationRoute({ kind: "run", id: "" })).toBe("/(tabs)/workflows");
  });

  it("ignores a non-string kind rather than coercing it", () => {
    expect(resolveNotificationRoute({ kind: 42 as unknown })).toBeNull();
    expect(resolveNotificationRoute({ kind: null as unknown })).toBeNull();
  });
});
