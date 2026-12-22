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
  scheduleNotificationAsync: vi.fn(),
  getExpoPushTokenAsync: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  addNotificationResponseReceivedListener: vi.fn(),
  addNotificationReceivedListener: vi.fn(),
  AndroidImportance: { DEFAULT: 3 },
}));
vi.mock("expo-device", () => ({ isDevice: true }));
vi.mock("expo-constants", () => ({ default: { expoConfig: {} } }));
const ios = vi.hoisted(() => vi.fn());
vi.mock("./iosPairing", () => ({ listenIOSPairing: ios }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
import { Platform } from "react-native";
vi.mock("./api", () => ({ apiFetch: vi.fn() }));
vi.mock("./observability", () => ({ captureException: vi.fn() }));
vi.mock("./i18n", () => ({ t: (key: string) => key }));

import { pairingPush, presentFindingNotification, resolveNotificationRoute } from "./notifications";
import * as Notifications from "expo-notifications";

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

  it("SOH-09 d: a company push that names a pipeline lands on that pipeline; unsafe ids do not", () => {
    expect(resolveNotificationRoute({ kind: "company", id: "co-1", pipelineId: "pl_9" })).toBe("/workflows/pl_9");
    expect(resolveNotificationRoute({ kind: "company", id: "co-1", pipelineId: "../x" })).toBe("/companies/co-1");
    expect(resolveNotificationRoute({ kind: "company", id: "co-1", pipelineId: 5 })).toBe("/companies/co-1");
    expect(resolveNotificationRoute({ kind: "company", pipelineId: "pl_9" })).toBe("/(tabs)/companies");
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

describe("daemon chat findings (FK-14)", () => {
  it("routes relay-chat taps to the chat screen, rejecting unsafe ids", () => {
    expect(resolveNotificationRoute({ kind: "relay-chat", id: "sess-42" })).toBe("/companion/chat/sess-42");
    expect(resolveNotificationRoute({ kind: "relay-chat", id: "../x" })).toBe("/companion");
    expect(resolveNotificationRoute({ kind: "relay-chat" })).toBe("/companion");
  });

  it("posts a local notification only with existing permission and never prompts", async () => {
    const get = vi.mocked(Notifications.getPermissionsAsync);
    const schedule = vi.mocked(Notifications.scheduleNotificationAsync);
    const request = vi.mocked(Notifications.requestPermissionsAsync);
    get.mockResolvedValueOnce({ status: "denied" } as never);
    expect(await presentFindingNotification("t", "b", "s1")).toBe(false);
    expect(schedule).not.toHaveBeenCalled();
    get.mockResolvedValueOnce({ status: "granted" } as never);
    expect(await presentFindingNotification("New finding", "1 change", "s1")).toBe(true);
    expect(schedule).toHaveBeenCalledWith({
      content: { title: "New finding", body: "1 change", data: { kind: "relay-chat", id: "s1" } },
      trigger: null,
    });
    get.mockRejectedValueOnce(new Error("native"));
    expect(await presentFindingNotification("t", "b", "s1")).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });
});

it("keeps approval detail off by default and requires the exact v1 locator when enabled", async () => {
  const data = { v: 1, kind: "approval", id: "a_1", runId: "ignore" };
  expect(resolveNotificationRoute(data)).toBe("/(tabs)/approvals");
  vi.resetModules();
  vi.doMock("./approvalTarget", () => ({ APPROVAL_PUSH_DETAIL: true }));
  try {
    const route = (await import("./notifications")).resolveNotificationRoute;
    expect(route(data)).toBe("/approval/a_1");
    for (const invalid of [{ v: 2 }, { id: "../a" }, { id: ["a"] }, { id: undefined }]) {
      expect(route({ ...data, ...invalid })).toBe("/(tabs)/approvals");
    }
  } finally {
    vi.doUnmock("./approvalTarget");
    vi.resetModules();
  }
});

it("uses only the silent remote bridge for iOS pairing and fails closed if unavailable", () => {
  const receive = vi.fn();
  const remove = vi.fn();
  ios.mockReturnValueOnce(remove);
  expect(pairingPush.listen(receive)).toBe(remove);
  expect(ios).toHaveBeenCalledExactlyOnceWith(receive);
  ios.mockImplementationOnce(() => { throw Error("missing"); });
  expect(() => pairingPush.listen(receive)).toThrow("missing");
  expect(Notifications.addNotificationReceivedListener).not.toHaveBeenCalled();
});

it("takes Android pairing data only from remote receipt and never routes or presents it", async () => {
  const data = { kind: "pairing-challenge" };
  const remove = vi.fn();
  const listen = vi.mocked(Notifications.addNotificationReceivedListener).mockReturnValue({ remove });
  const receive = vi.fn();
  Object.assign(Platform, { OS: "android" });
  const stop = pairingPush.listen(receive);
  Object.assign(Platform, { OS: "ios" });
  const emit = listen.mock.calls.at(-1)![0];
  const notification = (type: string) => ({ request: { trigger: { type }, content: { data } } }) as unknown as Notifications.Notification;
  emit(notification("calendar"));
  emit(notification("push"));
  stop();
  expect(receive).toHaveBeenCalledExactlyOnceWith(data);
  expect(remove).toHaveBeenCalledOnce();
  expect(resolveNotificationRoute(data)).toBeNull();
  const handler = vi.mocked(Notifications.setNotificationHandler).mock.calls[0][0]!;
  expect(Object.values(await handler.handleNotification(notification("push"))).every(value => value === false)).toBe(true);
});
