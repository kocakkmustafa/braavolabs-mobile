import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * api.ts -> ./i18n -> react-native (Flow-typed source) cannot be parsed by the
 * node-env test runner. api.ts's ONLY react-native chain is through ./i18n, so
 * mocking t() fully severs it — no RN transform needed. (offlineRouting.ts, api.ts's
 * other import, is pure and import nothing native.)
 */
vi.mock("./i18n", () => ({ t: (k: string) => k }));

import { api, apiFetch, setApiRefreshHook, setOfflineModeAccessor, OfflineBlockedError } from "./api";

const okResponse = () => ({ ok: true, status: 200, json: async () => ({}) });

describe("apiFetch offline routing (E8 choke-point)", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn(async () => okResponse());
    vi.stubGlobal("fetch", fetchSpy);
    setOfflineModeAccessor(null); // reset shared module state each test
    setApiRefreshHook(null);
  });

  afterEach(() => {
    setOfflineModeAccessor(null);
    setApiRefreshHook(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("REGRESSION: offline ON + server-run never egresses (throws OfflineBlockedError, fetch NOT called)", async () => {
    setOfflineModeAccessor(() => true);
    await expect(
      apiFetch("/pipelines/p1/run", { method: "POST", body: JSON.stringify({ input: {} }) }),
    ).rejects.toBeInstanceOf(OfflineBlockedError);
    // The actual privacy bug: data must not leave the device.
    expect(fetchSpy).not.toHaveBeenCalled();

    // steer / ask_user answer / draft-approve are all server-orchestrated too
    await expect(apiFetch("/runs/r1/steer", { method: "POST", body: "{}" })).rejects.toBeInstanceOf(
      OfflineBlockedError,
    );
    await expect(apiFetch("/approvals/a1/decide", { method: "POST", body: "{}" })).rejects.toBeInstanceOf(
      OfflineBlockedError,
    );
    await expect(apiFetch("/drafts/d1/approve", { method: "POST", body: "{}" })).rejects.toBeInstanceOf(
      OfflineBlockedError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offline ON: a no to an approval goes out at once, a yes and an answer to a question do not", async () => {
    setOfflineModeAccessor(() => true);
    fetchSpy.mockResolvedValue({ ...okResponse(), json: async () => ({ success: true, decision: "REJECTED" }) });
    await expect(api.decideApproval("synthetic", "a1", "REJECTED")).resolves.toMatchObject({ decision: "REJECTED" });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchSpy.mock.calls[0]![1].body)).toEqual({ decision: "REJECTED" });
    await expect(api.decideApproval("synthetic", "a1", "APPROVED")).rejects.toBeInstanceOf(OfflineBlockedError);
    await expect(api.decideApproval("synthetic", "a1", "APPROVED", "my answer")).rejects.toBeInstanceOf(OfflineBlockedError);
    await expect(api.openApproval("synthetic", "a1")).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("offline ON + infra (auth refresh) still reaches the cloud — login must work with the toggle on", async () => {
    setOfflineModeAccessor(() => true);
    await apiFetch("/auth/refresh", { method: "POST", body: "{}" });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(String(fetchSpy.mock.calls[0]![0])).toContain("/auth/refresh");
  });

  it("offline ON blocks Chat and bodyless Explain with zero fetches", async () => {
    setOfflineModeAccessor(() => true);
    await expect(api.explainRun("synthetic", "r1")).rejects.toBeInstanceOf(OfflineBlockedError);
    await expect(api.cascade("synthetic", "synthetic prompt")).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offline ON blocks unknown writes with or without bodies", async () => {
    setOfflineModeAccessor(() => true);
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      for (const body of [undefined, "{}"]) {
        await expect(apiFetch("/future", { method, body })).rejects.toBeInstanceOf(OfflineBlockedError);
      }
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offline OFF: a server-run path egresses normally (no block)", async () => {
    setOfflineModeAccessor(() => false);
    await apiFetch("/pipelines/p1/run", { method: "POST", body: "{}" });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("accessor unset (pre-boot / online): server-run egresses as before", async () => {
    await apiFetch("/pipelines/p1/run", { method: "POST", body: "{}" });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("forceCloud bypasses the offline gate for one call (the 'run in cloud' override)", async () => {
    setOfflineModeAccessor(() => true);
    // Without forceCloud this server-run is OfflineBlockedError; with it, it egresses.
    await apiFetch("/pipelines/p1/run", { method: "POST", body: "{}", forceCloud: true });
    expect(fetchSpy).toHaveBeenCalledOnce();
    await expect(apiFetch("/runs/r1/steer", { method: "POST", body: "{}" })).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("rechecks the preference after a 401 refresh and preserves the typed block", async () => {
    let offline = false;
    setOfflineModeAccessor(() => offline);
    setApiRefreshHook(async () => { offline = true; return "synthetic-fresh"; });
    fetchSpy.mockResolvedValueOnce({ ...okResponse(), ok: false, status: 401 });
    await expect(api.explainRun("synthetic-old", "r1")).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("retains IAP verification and explicit same-action permission across auth refresh", async () => {
    setOfflineModeAccessor(() => true);
    setApiRefreshHook(async () => "synthetic-fresh");
    for (const [path, forceCloud] of [["/billing/iap/verify", false], ["/pipelines/p1/run", true]] as const) {
      fetchSpy.mockClear();
      fetchSpy.mockResolvedValueOnce({ ...okResponse(), ok: false, status: 401 });
      await apiFetch(path, { method: "POST", body: "{}", token: "synthetic-old", forceCloud });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    }
  });

  it("preserves every inventoried account, billing, consent and lifecycle mutation", async () => {
    setOfflineModeAccessor(() => true);
    const mutations: [string, string][] = [
      ["POST", "/auth/login"], ["POST", "/auth/register"], ["POST", "/auth/forgot-password"],
      ["POST", "/auth/verify-email/resend"], ["POST", "/auth/apple/mobile"],
      ["POST", "/auth/google/mobile"], ["POST", "/auth/github/mobile"], ["POST", "/auth/refresh"],
      ["POST", "/auth/logout"], ["POST", "/devices/push-token"], ["DELETE", "/devices/push-token"], ["DELETE", "/devices/push-session"], ["PATCH", "/devices/push-token/locale"],
      ["PATCH", "/devices/notification-prefs"], ["POST", "/devices/notification-test"], ["POST", "/users/me/ai-consent"],
      ["POST", "/users/me/report-content"], ["DELETE", "/users/me"],
      ["PATCH", "/companies/c1"], ["DELETE", "/companies/c1"], ["POST", "/billing/iap/verify"],
    ];
    for (const [method, path] of mutations) await apiFetch(path, { method, body: "{}" });
    expect(fetchSpy).toHaveBeenCalledTimes(mutations.length);
  });

  it("blocks URL aliases before fetch for reads and company lifecycle mutations", async () => {
    setOfflineModeAccessor(() => true);
    for (const path of ["/research/cascade#fragment", "/research/ca\tscade", "/research/dummy/../cascade", "/research/%63ascade"]) {
      for (const method of ["GET", "HEAD"]) {
        await expect(apiFetch(path, { method })).rejects.toBeInstanceOf(OfflineBlockedError);
      }
    }
    await expect(api.archiveCompany("synthetic", "..\u0000")).rejects.toBeInstanceOf(OfflineBlockedError);
    await expect(api.archiveCompany("synthetic", "..\u001f")).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
