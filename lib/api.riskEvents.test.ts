import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
import { api, ApiError, setApiRefreshHook, setOfflineModeAccessor } from "./api";

const wireEvent = {
  id: "risk-1", tenantId: "tenant-test", actor: "governance",
  action: "governance.cost_anomaly_stop", resource: "run", resourceId: "run-1",
  details: { reason: "Test budget condition", stopType: "cost_anomaly_stop" },
  createdAt: "2026-09-08T08:00:00.000Z",
};

describe("actual riskEvents GET response contract", () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    fetchSpy.mockReset();
    vi.stubGlobal("fetch", fetchSpy);
    setOfflineModeAccessor(null);
    setApiRefreshHook(null);
  });
  afterEach(() => {
    setOfflineModeAccessor(null);
    setApiRefreshHook(null);
    vi.unstubAllGlobals();
  });

  it("adapts the real ActivityLog writer schema through the public API method", async () => {
    fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => [wireEvent] });
    expect(await api.riskEvents("synthetic")).toEqual([{
      id: "risk-1", companyId: null, type: "governance.cost_anomaly_stop",
      severity: "UNKNOWN", message: "Test budget condition", errorReason: null, createdAt: wireEvent.createdAt,
    }]);
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy.mock.calls[0]![0]).toContain("/dashboard/risk-events?limit=50");
  });

  it("rejects malformed successful data so the screen cannot treat it as all clear", async () => {
    fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => ({ events: [] }) });
    await expect(api.riskEvents("synthetic")).rejects.toMatchObject({ name: "InvalidRiskEventsError" });
  });

  it("keeps the authenticated read allowed when new AI requests are blocked", async () => {
    setOfflineModeAccessor(() => true);
    fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => [wireEvent] });
    expect((await api.riskEvents("synthetic", 7))[0]!.type).toBe(wireEvent.action);
    expect(fetchSpy.mock.calls[0]![0]).toContain("?limit=7");
  });

  it("preserves a legacy canonical result through the public method", async () => {
    const canonical = { id: "legacy", companyId: "company", type: "loop_stop", severity: "CRITICAL", message: "Original reason", createdAt: wireEvent.createdAt };
    fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => [canonical] });
    expect(await api.riskEvents("synthetic")).toEqual([canonical]);
  });

  it("does not catch server errors as successful empty data", async () => {
    fetchSpy.mockResolvedValue({ ok: false, status: 503, json: async () => ({ error: "Temporary failure" }) });
    await expect(api.riskEvents("synthetic")).rejects.toBeInstanceOf(ApiError);
  });

  it("normalizes the refreshed response and preserves malformed-row rejection", async () => {
    setApiRefreshHook(async () => "synthetic-new");
    fetchSpy.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    fetchSpy.mockResolvedValueOnce({ ok: true, status: 200, json: async () => [wireEvent, null] });
    await expect(api.riskEvents("synthetic-old")).rejects.toMatchObject({ name: "InvalidRiskEventsError" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
