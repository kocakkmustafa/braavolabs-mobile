import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Android sales are not open: the Play product and the server-side Google
// verification are not ready. With ANDROID_IAP_ENABLED=false the Android build
// must never open a Play Billing connection or query products; iOS is unchanged.
const iapMock = vi.hoisted(() => ({
  initConnection: vi.fn(),
  purchaseUpdatedListener: vi.fn(),
  purchaseErrorListener: vi.fn(),
  fetchProducts: vi.fn(),
  requestPurchase: vi.fn(),
  finishTransaction: vi.fn(),
  getAvailablePurchases: vi.fn(),
}));
vi.mock("expo-iap", () => iapMock);
vi.mock("./api", () => ({ api: { verifyIap: vi.fn(), getIapEntitlement: vi.fn() } }));

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PKG = {
  identifier: "com.braavolabs.individual.monthly",
  productId: "com.braavolabs.individual.monthly",
  priceLabel: "TRY 1",
  period: "monthly" as const,
  tier: "INDIVIDUAL" as const,
};

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock("./iapConfig");
  for (const fn of Object.values(iapMock)) fn.mockReset();
  iapMock.initConnection.mockResolvedValue(true);
  iapMock.purchaseUpdatedListener.mockReturnValue({ remove: vi.fn() });
  iapMock.purchaseErrorListener.mockReturnValue({ remove: vi.fn() });
  iapMock.fetchProducts.mockResolvedValue([]);
  iapMock.getAvailablePurchases.mockResolvedValue([]);
});

async function load(androidEnabled: boolean) {
  vi.doMock("./iapConfig", () => ({ ANDROID_IAP_ENABLED: androidEnabled }));
  return import("./iap");
}

describe("Android IAP build constant", () => {
  it("ships switched off: opening Android sales is an Orchestration decision, not a code default", async () => {
    const shipped = await vi.importActual<{ ANDROID_IAP_ENABLED: boolean }>("./iapConfig");
    expect(shipped.ANDROID_IAP_ENABLED).toBe(false);
    expect(readFileSync(resolve(ROOT, "lib/iapConfig.ts"), "utf8")).toMatch(/export const ANDROID_IAP_ENABLED = false;/);
  });

  it("Android with the constant off: UNAVAILABLE, no Play Billing connection, no product query", async () => {
    const iap = await load(false);
    await expect(iap.ensureIapReady("android")).resolves.toBe("UNAVAILABLE");
    await expect(iap.listOfferings("android")).resolves.toEqual([]);
    expect(iapMock.initConnection).not.toHaveBeenCalled();
    expect(iapMock.fetchProducts).not.toHaveBeenCalled();
    expect(iapMock.purchaseUpdatedListener).not.toHaveBeenCalled();
  });

  it("Android with the constant off: restore reports unavailable and never reads the store; purchase is refused", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const iap = await load(false);
    const restored = await iap.restorePurchases("token", "android");
    expect(restored.retryRequired).toBe(true);
    expect(restored.effectiveTier).toBeNull();
    await expect(iap.purchasePackage("token", "android", { ...PKG, offerToken: "x" })).rejects.toThrow(/unavailable/i);
    warn.mockRestore();
    expect(iapMock.initConnection).not.toHaveBeenCalled();
    expect(iapMock.getAvailablePurchases).not.toHaveBeenCalled();
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();
  });

  it("iOS is unchanged with the Android constant off: it connects and queries products", async () => {
    iapMock.fetchProducts.mockResolvedValue([{ id: PKG.productId, displayPrice: "TRY 1", platform: "ios" }]);
    const iap = await load(false);
    await expect(iap.ensureIapReady("ios")).resolves.toBe("READY");
    expect(iapMock.initConnection).toHaveBeenCalledTimes(1);
    const offerings = await iap.listOfferings("ios");
    expect(iapMock.fetchProducts).toHaveBeenCalledTimes(1);
    expect(offerings.map((o) => o.productId)).toEqual([PKG.productId]);
  });

  it("Android with the constant on (future switch): behaves as before and connects", async () => {
    const iap = await load(true);
    await expect(iap.ensureIapReady("android")).resolves.toBe("READY");
    expect(iapMock.initConnection).toHaveBeenCalledTimes(1);
  });
});
