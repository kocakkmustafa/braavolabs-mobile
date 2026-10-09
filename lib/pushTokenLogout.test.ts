import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const notificationMock = vi.hoisted(() => ({
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn(),
  getPermissionsAsync: vi.fn().mockResolvedValue({ status: "granted" }),
  requestPermissionsAsync: vi.fn().mockResolvedValue({ status: "granted" }),
  getExpoPushTokenAsync: vi.fn().mockResolvedValue({ data: "ExponentPushToken[test]" }),
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
}));
vi.mock("expo-notifications", () => notificationMock);

vi.mock("expo-device", () => ({
  isDevice: true,
  deviceName: "Test Phone",
  osVersion: "18.0",
}));
vi.mock("expo-constants", () => ({
  default: { expoConfig: { extra: { eas: { projectId: "project-id" } } } },
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

const apiMock = vi.hoisted(() => ({
  apiFetch: vi.fn().mockResolvedValue({ success: true }),
  unregisterPushToken: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./api", () => ({
  apiFetch: apiMock.apiFetch,
  api: {
    unregisterPushToken: apiMock.unregisterPushToken,
    logout: apiMock.logout,
  },
}));

const captureException = vi.hoisted(() => vi.fn());
vi.mock("./observability", () => ({ captureException }));
vi.mock("./i18n", () => ({ t: (key: string) => key }));

import {
  resetPushTokenLifecycleForTests,
  resolvePushTokenForSession,
  revokePushTokenForLogout,
  revokePushTokenThenLogout,
  syncPushToken,
} from "./notifications";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

beforeEach(() => {
  vi.clearAllMocks();
  resetPushTokenLifecycleForTests();
  notificationMock.getPermissionsAsync.mockResolvedValue({ status: "granted" });
  notificationMock.getExpoPushTokenAsync.mockResolvedValue({
    data: "ExponentPushToken[test]",
  });
  apiMock.apiFetch.mockResolvedValue({ success: true });
  apiMock.unregisterPushToken.mockResolvedValue(undefined);
  apiMock.logout.mockResolvedValue(undefined);
});

describe("push-token logout lifecycle", () => {
  it("single-flights concurrent token resolution", async () => {
    const first = resolvePushTokenForSession();
    const second = resolvePushTokenForSession();

    await expect(Promise.all([first, second])).resolves.toEqual([
      "ExponentPushToken[test]",
      "ExponentPushToken[test]",
    ]);
    expect(notificationMock.getExpoPushTokenAsync).toHaveBeenCalledTimes(1);
  });

  it("never asks permission or acquires a fresh token during logout", async () => {
    await expect(revokePushTokenThenLogout("old-jwt")).resolves.toEqual({
      status: "not_registered",
      attempts: 0,
    });

    expect(notificationMock.getPermissionsAsync).not.toHaveBeenCalled();
    expect(notificationMock.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(notificationMock.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(apiMock.unregisterPushToken).not.toHaveBeenCalled();
    expect(apiMock.logout).toHaveBeenCalledTimes(1);
    expect(apiMock.logout).toHaveBeenCalledWith("old-jwt");
  });

  it("unregisters the cached token with the captured old JWT", async () => {
    await syncPushToken("old-jwt", "ExponentPushToken[cached]");

    await expect(revokePushTokenThenLogout("old-jwt")).resolves.toEqual({
      status: "revoked",
      attempts: 1,
    });
    expect(apiMock.unregisterPushToken).toHaveBeenCalledWith(
      "old-jwt",
      "ExponentPushToken[cached]",
    );
    expect(apiMock.logout).toHaveBeenCalledTimes(1);
    expect(apiMock.unregisterPushToken.mock.invocationCallOrder[0]).toBeLessThan(
      apiMock.logout.mock.invocationCallOrder[0],
    );
  });

  it("retries transient revocation failures before logging out", async () => {
    await syncPushToken("old-jwt", "ExponentPushToken[cached]");
    apiMock.unregisterPushToken
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(undefined);

    await expect(
      revokePushTokenThenLogout("old-jwt", {
        maxAttempts: 3,
        retryDelay: async () => {},
      }),
    ).resolves.toEqual({ status: "revoked", attempts: 2 });
    expect(apiMock.unregisterPushToken).toHaveBeenCalledTimes(2);
    expect(apiMock.logout).toHaveBeenCalledTimes(1);
  });

  it("retains the token after exhaustion and permits an explicit same-process retry", async () => {
    await syncPushToken("old-jwt", "ExponentPushToken[cached]");
    apiMock.unregisterPushToken.mockRejectedValue(new Error("offline"));

    await expect(
      revokePushTokenForLogout("old-jwt", {
        maxAttempts: 2,
        retryDelay: async () => {},
      }),
    ).resolves.toEqual({ status: "retry_exhausted", attempts: 2 });
    expect(captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ source: "revokePushTokenForLogout", attempts: 2 }),
    );

    apiMock.unregisterPushToken.mockResolvedValue(undefined);
    await expect(
      revokePushTokenForLogout("old-jwt", {
        maxAttempts: 1,
        retryDelay: async () => {},
      }),
    ).resolves.toEqual({ status: "revoked", attempts: 1 });
  });

  it("calls auth logout exactly once even when unregister retries exhaust", async () => {
    await syncPushToken("old-jwt", "ExponentPushToken[cached]");
    apiMock.unregisterPushToken.mockRejectedValue(new Error("offline"));

    await revokePushTokenThenLogout("old-jwt", {
      maxAttempts: 2,
      retryDelay: async () => {},
    });
    expect(apiMock.unregisterPushToken).toHaveBeenCalledTimes(2);
    expect(apiMock.logout).toHaveBeenCalledTimes(1);
  });

  it("allows the next login sync to upsert the retained device token", async () => {
    await syncPushToken("old-jwt", "ExponentPushToken[cached]");
    apiMock.unregisterPushToken.mockRejectedValue(new Error("offline"));
    await revokePushTokenForLogout("old-jwt", {
      maxAttempts: 1,
      retryDelay: async () => {},
    });

    await syncPushToken("new-jwt", "ExponentPushToken[cached]");
    expect(apiMock.apiFetch).toHaveBeenLastCalledWith(
      "/devices/push-token",
      expect.objectContaining({ token: "new-jwt" }),
    );
  });

  it("does not prompt or acquire a token during a denied foreground attempt", async () => {
    notificationMock.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    await expect(resolvePushTokenForSession({ allowRequest: false })).resolves.toBeNull();
    expect(notificationMock.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(notificationMock.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(apiMock.apiFetch).not.toHaveBeenCalled();
  });

  it("starts async cleanup before immediate local clear and routing", () => {
    const source = readFileSync(resolve(ROOT, "app/settings/index.tsx"), "utf8");
    const cleanup = source.indexOf("revokePushTokenThenLogout(token)");
    const clear = source.indexOf("clearAuth();", cleanup);
    const route = source.indexOf('router.replace("/(auth)/login")', clear);

    expect(cleanup).toBeGreaterThan(-1);
    expect(clear).toBeGreaterThan(cleanup);
    expect(route).toBeGreaterThan(clear);
    expect(source).not.toContain("api.logout(token)");
  });

  it("does not persist the old JWT or push token", () => {
    const files = [
      resolve(ROOT, "lib/notifications.ts"),
      resolve(ROOT, "lib/usePushNotifications.ts"),
      resolve(ROOT, "app/settings/index.tsx"),
    ];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/SecureStore|AsyncStorage|persist\s*\(/);
    }
  });
});
