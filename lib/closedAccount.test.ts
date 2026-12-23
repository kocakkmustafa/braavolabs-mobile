import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({ write: vi.fn(), share: vi.fn() }));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" }, AppState: { currentState: "active" },
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Share: { share: native.share, sharedAction: "sharedAction" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
vi.mock("expo-crypto", () => ({ randomUUID: () => "00000000-0000-4000-8000-000000000001" }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  Directory: class { create() {} },
  File: class { uri = "file"; create() {} write = native.write; delete() {} },
}));

import { api, ApiError } from "./api";
import { closedAccountOwner, dismissClosedAccount, useClosedAccount } from "./closedAccount";
import { errorMessage, messageForApiStatus, setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { exportPersonalData } from "./personalExport";
import { useAppStore } from "./store";

const claims = Buffer.from(JSON.stringify({ userId: "user", tenantId: "tenant", typ: "closed_account" })).toString("base64url");
const pass = `head.${claims}.sign`;
const refusal = { error: "server sentence", code: "ACCOUNT_CLOSED", details: { closedAccountToken: pass } };
const data = {
  exportedAt: "2026-01-01T00:00:00Z", profile: { id: "user" }, tenant: { id: "tenant" },
  companyMemberships: [], approvalDecisions: [], ownedRuns: [], devices: [], activity: [],
  notificationPreferences: null, skillPublisher: null, subscription: { storeSubscriptions: [] },
};
const fetchSpy = vi.fn();
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const signal = () => new AbortController().signal;
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(done => setTimeout(done, 0)); };

beforeEach(() => {
  vi.stubGlobal("fetch", fetchSpy);
  fetchSpy.mockReset();
  native.write.mockReset();
  native.share.mockReset().mockResolvedValue({ action: "sharedAction" });
  useAppStore.getState().clearAuth();
  dismissClosedAccount();
});
afterEach(() => { vi.unstubAllGlobals(); setLocale("en", { persist: false }); });

describe("closed account", () => {
  it("a refused sign-in opens the notice with the pass and creates no session", async () => {
    fetchSpy.mockResolvedValueOnce(answer(403, refusal));
    const error = await api.login("a@example.invalid", "x").catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 403, code: "ACCOUNT_CLOSED" });
    expect(useClosedAccount.getState()).toEqual({ open: true, pass });
    expect(useAppStore.getState().token).toBeNull();
    expect(errorMessage(error)).toBe(t("closedAccount.title"));
  });

  it("another 403 opens nothing and keeps its message", async () => {
    fetchSpy.mockResolvedValueOnce(answer(403, { error: "no", code: "OTHER" }));
    await expect(api.login("a@example.invalid", "x")).rejects.toBeInstanceOf(ApiError);
    expect(useClosedAccount.getState().open).toBe(false);
    expect(messageForApiStatus(403, "OTHER")).toBe(messageForApiStatus(403));
  });

  it.each([
    ["a revoked refresh", 401, { error: "revoked" }, null],
    ["a refused refresh with a pass", 403, refusal, pass],
  ])("an open session ends when support closes the account: %s", async (_name, status, body, expected) => {
    useAppStore.getState().setAuth("live", "tenant", { id: "user", email: "u@example.invalid", name: null }, "refresh");
    fetchSpy.mockResolvedValueOnce(answer(403, { error: "closed", code: "ACCOUNT_CLOSED" }));
    fetchSpy.mockResolvedValueOnce(answer(status, body));
    await expect(api.me("live")).rejects.toMatchObject({ code: "ACCOUNT_CLOSED" });
    await flush();
    expect(useAppStore.getState().token).toBeNull();
    expect(useClosedAccount.getState()).toEqual({ open: true, pass: expected });
  });

  it("exports and deletes with the pass only, also while somebody else is signed in", async () => {
    useAppStore.getState().setAuth("other", "tenant-2", { id: "other", email: "o@example.invalid", name: null }, "refresh");
    fetchSpy.mockResolvedValueOnce(answer(200, data)).mockResolvedValueOnce(answer(200, { success: true }));
    await expect(exportPersonalData(closedAccountOwner(pass), signal(), undefined, true)).resolves.toBe("shared");
    await expect(api.deleteClosedAccount(pass)).resolves.toEqual({ success: true });
    expect(fetchSpy.mock.calls.map(([url, init]) => [new URL(url).pathname.replace("/api/v1", ""), init.headers.Authorization]))
      .toEqual([["/users/me/export", `Bearer ${pass}`], ["/users/me", `Bearer ${pass}`]]);
    expect(JSON.parse(native.write.mock.calls[0][0])).toEqual(data);
    expect(useAppStore.getState().token).toBe("other");
  });

  it("refuses the data of somebody else and an unreadable pass, and says when the pass has ended", async () => {
    fetchSpy.mockResolvedValueOnce(answer(200, { ...data, profile: { id: "other" } }));
    await expect(exportPersonalData(closedAccountOwner(pass), signal(), undefined, true)).resolves.toBe("failed");
    await expect(exportPersonalData(closedAccountOwner("broken"), signal(), undefined, true)).resolves.toBe("failed");
    expect(fetchSpy).toHaveBeenCalledOnce();
    fetchSpy.mockResolvedValueOnce(answer(401, { error: "expired" }));
    await expect(exportPersonalData(closedAccountOwner(pass), signal(), undefined, true)).resolves.toBe("passEnded");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(native.write).not.toHaveBeenCalled();
  });

  it.each(SUPPORTED_LOCALES)("%s states the rule and the reason in its own language", locale => {
    const keys = ["auth.adultsOnly", ...["title", "body", "signInFirst", "delete", "deleteConfirm", "deleteYes", "deleting", "failed", "expired", "back"].map(key => `closedAccount.${key}`)];
    const english = keys.map(key => t(key));
    setLocale(locale, { persist: false });
    keys.forEach((key, i) => {
      expect(t(key)).not.toBe(key);
      if (locale !== "en") expect(t(key)).not.toBe(english[i]);
    });
    for (const key of ["auth.adultsOnly", "closedAccount.body"]) expect(t(key)).toContain("18");
  });

  it("the rule stands on sign-in, sign-up and account settings, and nothing asks for an age", () => {
    for (const path of ["../app/(auth)/login.tsx", "../app/(auth)/register.tsx", "../app/settings/index.tsx"]) {
      const source = readFileSync(new URL(path, import.meta.url), "utf8");
      expect(source).toContain('t("auth.adultsOnly")');
      expect(source).not.toMatch(/birth|dateOfBirth|DateTimePicker/i);
    }
  });
});
