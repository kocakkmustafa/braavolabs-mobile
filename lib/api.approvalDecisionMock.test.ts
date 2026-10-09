import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
beforeEach(() => { vi.resetModules(); vi.stubEnv("EXPO_PUBLIC_MOCK", "1"); vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it.each(["APPROVED", "REJECTED"] as const)("demo decisions return the actual %s outcome wire shape without egress", async decision => {
  const { api } = await import("./api");
  await expect(api.decideApproval("synthetic-token", "synthetic-id", decision)).resolves.toEqual({ success: true, decision });
  expect(fetch).not.toHaveBeenCalled();
});
