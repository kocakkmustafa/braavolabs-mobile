import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
import { api, OfflineBlockedError, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";
import { AskSelectionProtocolError, AskSelectionUnsupportedError } from "./askSelection";
import { classifyPath, routeGeneration } from "./offlineRouting";

let fetcher: ReturnType<typeof vi.fn>;
const choice = { provider: "SYNTHETIC_A", model: "model-a", reasoningEffort: "high" as const };
const response = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
beforeEach(() => { fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher); setOfflineModeAccessor(null); setAuthSessionAccessor(null); });
afterEach(() => { vi.unstubAllGlobals(); setOfflineModeAccessor(null); });
describe("mobile Ask selected API adapter", () => {
  it("reads tenant options with auth while AI generation is blocked", async () => {
    setOfflineModeAccessor(() => true);
    fetcher.mockResolvedValueOnce(response({ selectionContract: "exact-single-v1", selections: [{ provider: choice.provider, model: choice.model, reasoningEfforts: ["high"] }] }));
    const result = await api.askModelOptions("synthetic-token");
    expect(result.selections[0].provider).toBe(choice.provider);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toMatch(/\/research\/cascade\/options$/);
    expect(init.method ?? "GET").toBe("GET");
    expect(init.headers.Authorization).toBe("Bearer synthetic-token");
    expect(init.body).toBeUndefined();
  });
  it("posts only the prompt and exact selection to the opt-in path", async () => {
    fetcher.mockResolvedValueOnce(response({ answer: "Synthetic selected answer", provider: choice.provider, model: choice.model, totalCostUsd: 0.002, selection: choice, attempts: [{ provider: choice.provider, model: choice.model }], escalated: false }));
    const result = await api.selectedCascade("synthetic-token", "Synthetic question", choice);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toMatch(/\/research\/cascade\/selected\?once=[0-9a-f-]{36}$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ prompt: "Synthetic question", selection: choice });
    expect(result.model).toBe(choice.model);
  });
  it.each([400, 401, 403, 404, 429, 503])("never automatically retries status %s through legacy cascade", async status => {
    fetcher.mockResolvedValueOnce(response({ error: "synthetic rejection" }, status));
    await expect(api.selectedCascade("synthetic-token", "question", choice)).rejects.toMatchObject({ status });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0][0])).toMatch(/\/cascade\/selected\?once=[0-9a-f-]{36}$/);
  });
  it("rejects a selected success whose actual model differs", async () => {
    fetcher.mockResolvedValueOnce(response({ answer: "Wrong model answer", provider: choice.provider, model: "OTHER", totalCostUsd: 1, selection: choice, attempts: [{ ...choice }], escalated: false }));
    await expect(api.selectedCascade("synthetic-token", "question", choice)).rejects.toBeInstanceOf(AskSelectionProtocolError);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("does not claim support for an unknown discovery contract", async () => {
    fetcher.mockResolvedValueOnce(response({ selectionContract: "future-v2", selections: [] }));
    await expect(api.askModelOptions("synthetic-token")).rejects.toBeInstanceOf(AskSelectionUnsupportedError);
  });
  it("blocks selected inference before fetch and never substitutes an on-device model", async () => {
    const cls = classifyPath("/research/cascade/selected", "POST", true);
    expect(routeGeneration({ cls, offlineMode: true })).toBe("blocked");
    setOfflineModeAccessor(() => true);
    await expect(api.selectedCascade("synthetic-token", "question", choice)).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("keeps the legacy automatic request unchanged", async () => {
    fetcher.mockResolvedValueOnce(response({ answer: "auto", provider: "ACTUAL", model: "automatic-result", totalCostUsd: 0 }));
    await api.cascade("synthetic-token", "question");
    expect(String(fetcher.mock.calls[0][0])).toMatch(/\/research\/cascade\?once=[0-9a-f-]{36}$/);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ prompt: "question" });
  });
  it.each(["", "   ", "x".repeat(4001)])("rejects invalid prompt length before any selected request (case %#)", async prompt => {
    await expect(api.selectedCascade("synthetic-token", prompt, choice)).rejects.toBeInstanceOf(RangeError);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
