import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * api.ts -> ./i18n -> react-native (Flow-typed source) cannot be parsed by the
 * node-env test runner. api.ts's ONLY react-native chain is through ./i18n, so
 * mocking t() fully severs it — no RN transform needed. (offlineRouting.ts and
 * onDeviceLLM.ts, api.ts's other imports, are pure and import nothing native.)
 */
vi.mock("./i18n", () => ({ t: (k: string) => k }));

import { apiFetch, setOfflineModeAccessor, OfflineBlockedError } from "./api";

const okResponse = () => ({ ok: true, status: 200, json: async () => ({}) });

describe("apiFetch offline routing (E8 choke-point)", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn(async () => okResponse());
    vi.stubGlobal("fetch", fetchSpy);
    setOfflineModeAccessor(null); // reset shared module state each test
  });

  afterEach(() => {
    setOfflineModeAccessor(null);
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

  it("offline ON + infra (auth refresh) still reaches the cloud — login must work with the toggle on", async () => {
    setOfflineModeAccessor(() => true);
    await apiFetch("/auth/refresh", { method: "POST", body: "{}" });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(String(fetchSpy.mock.calls[0]![0])).toContain("/auth/refresh");
  });

  it("offline ON + single-shot (explain) with no on-device backend falls through to cloud (observable: fetch called)", async () => {
    setOfflineModeAccessor(() => true);
    await apiFetch("/runs/r1/explain", { method: "POST" });
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it("offline ON + unknown write reaches the cloud, not blocked", async () => {
    setOfflineModeAccessor(() => true);
    await apiFetch("/companies", { method: "POST", body: "{}" });
    expect(fetchSpy).toHaveBeenCalledOnce();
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
  });
});
