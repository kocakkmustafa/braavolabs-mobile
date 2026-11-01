import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
import { apiFetch, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";

beforeEach(() => { vi.useFakeTimers(); setAuthSessionAccessor(null); setOfflineModeAccessor(null); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("full response deadline", () => {
  it("does not dispatch an already-aborted request", async () => {
    const caller = new AbortController(); caller.abort();
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(apiFetch("/synthetic", { signal: caller.signal })).rejects.toMatchObject({ status: 0 });
    expect(fetcher).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
  });
  it.each([200, 401, 500])("settles a stalled %s JSON body within the request budget", async status => {
    let signal!: AbortSignal;
    vi.stubGlobal("fetch", vi.fn((_url, options) => {
      signal = options.signal;
      return Promise.resolve({ status, ok: status === 200, json: () => new Promise(() => {}) });
    }));
    const pending = apiFetch("/synthetic", { timeoutMs: 10 });
    const assertion = expect(pending).rejects.toMatchObject({ status: 0 });
    await vi.advanceTimersByTimeAsync(11);
    await assertion;
    expect(signal.aborted).toBe(true);
  });
  it("caller abort remains effective after headers", async () => {
    const caller = new AbortController();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 200, ok: true, json: () => new Promise(() => {}) }));
    const pending = apiFetch("/synthetic", { signal: caller.signal, timeoutMs: 100 });
    const assertion = expect(pending).rejects.toMatchObject({ status: 0 });
    await Promise.resolve();
    caller.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });
  it("preserves successful JSON and 204, clearing deadline resources", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ value: 7 }) })
      .mockResolvedValueOnce({ status: 204, ok: true }));
    expect(await apiFetch("/synthetic")).toEqual({ value: 7 });
    expect(await apiFetch("/synthetic")).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
