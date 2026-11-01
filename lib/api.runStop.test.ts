import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
import { api, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";
import { classifyPath } from "./offlineRouting";

let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  setAuthSessionAccessor(null); setOfflineModeAccessor(null);
});
afterEach(() => { setOfflineModeAccessor(null); vi.unstubAllGlobals(); });
describe("existing server run stop contract", () => {
  it("POSTs a non-generative stop with AI blocking enabled, without a cloud override", async () => {
    setOfflineModeAccessor(() => true);
    fetcher.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true, status: "CANCELLED" }) });
    await expect(api.stopRun("synthetic-token", "run-1")).resolves.toEqual({ success: true, status: "CANCELLED" });
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toMatch(/\/runs\/run-1\/stop$/);
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer synthetic-token");
    expect(JSON.parse(init.body)).toEqual({});
  });
  it.each([{}, { success: false, status: "CANCELLED" }, { success: true, status: "RUNNING" }, null])("does not turn malformed acknowledgement %j into stop success", async body => {
    fetcher.mockResolvedValueOnce({ ok: true, status: 200, json: async () => body });
    await expect(api.stopRun("synthetic-token", "run-1")).rejects.toMatchObject({ status: 502 });
  });
  it.each([400, 401, 404, 500])("preserves server rejection status %s", async status => {
    fetcher.mockResolvedValueOnce({ ok: false, status, json: async () => ({ error: "synthetic server rejection" }) });
    await expect(api.stopRun("synthetic-token", "run-1")).rejects.toMatchObject({ status });
  });
  it("inventories only the exact stop mutation as non-generative", () => {
    expect(classifyPath("/runs/run-1/stop", "POST", true)).toBe("infra");
    for (const path of ["/runs/run-1/stop/extra", "/runs/../stop", "/runs/run%2F1/stop", "/runs/run-1/start"]) {
      expect(classifyPath(path, "POST", true)).not.toBe("infra");
    }
    expect(classifyPath("/runs/run-1/stop", "DELETE", false)).toBe("unknown-write");
  });
});
