import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (k: string) => k }));

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
  vi.stubGlobal("__DEV__", false);
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("offline policy before mock dispatch", () => {
  it("blocks single-shot, server and unknown mutations even in mock mode", async () => {
    const { apiFetch, OfflineBlockedError, setOfflineModeAccessor } = await import("./api");
    setOfflineModeAccessor(() => true);
    for (const path of ["/research/cascade", "/runs/r1/explain", "/pipelines/p1/run", "/future"]) {
      await expect(apiFetch(path, { method: "POST" })).rejects.toBeInstanceOf(OfflineBlockedError);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
