import { beforeEach, describe, expect, it, vi } from "vitest";

// A payment that comes later, or an app closed after paying: no plan before the money, and no Restore needed after it.
const store = vi.hoisted(() => ({
  initConnection: vi.fn(), purchaseUpdatedListener: vi.fn(), purchaseErrorListener: vi.fn(), fetchProducts: vi.fn(),
  requestPurchase: vi.fn(), finishTransaction: vi.fn(), getAvailablePurchases: vi.fn(),
}));
const server = vi.hoisted(() => ({ verifyIap: vi.fn(), getIapEntitlement: vi.fn(), billingSubscription: vi.fn() }));
const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("expo-iap", () => store);
vi.mock("./api", () => ({ api: server }));
vi.mock("./iapConfig", () => ({ ANDROID_IAP_ENABLED: true }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: {
  getItem: async (key: string) => disk.get(key) ?? null, setItem: async (key: string, value: string) => { disk.set(key, value); },
} }));

const PRODUCT = "com.braavolabs.individual.monthly";
const ANNA = { tenantId: "t-anna", userId: "anna" };
const BEN = { tenantId: "t-ben", userId: "ben" };
const granted = { outcome: "granted", receiptTier: "INDIVIDUAL", effectiveTier: "INDIVIDUAL", providerStatus: "active", expiresAt: "2099-09-01T00:00:00.000Z" };
const bought = (platform: "ios" | "android", purchaseState: string) => ({
  platform, productId: PRODUCT, transactionId: "tx-1", purchaseToken: "play-1", transactionDate: 1, purchaseState,
});
const status = (code: number) => Object.assign(new Error("x"), { status: code });

let iap: typeof import("./iap");
let updated: (purchase: unknown) => void;
let failed: (error: unknown) => void;
/** A new start of the app: memory is empty, the disk is not. */
async function start() {
  vi.resetModules();
  iap = await import("./iap");
  await iap.ensureIapReady("ios");
}
beforeEach(async () => {
  disk.clear();
  for (const fn of [...Object.values(store), ...Object.values(server)]) fn.mockReset();
  store.initConnection.mockResolvedValue(true);
  store.purchaseUpdatedListener.mockImplementation(listener => { updated = listener; });
  store.purchaseErrorListener.mockImplementation(listener => { failed = listener; });
  store.getAvailablePurchases.mockResolvedValue([]);
  store.fetchProducts.mockResolvedValue([{ id: PRODUCT, platform: "android", subscriptionOffers: [{ offerTokenAndroid: "offer", displayPrice: "1" }] }]);
  server.getIapEntitlement.mockResolvedValue({ effectiveTier: null, hasManualReview: false });
  server.billingSubscription.mockResolvedValue({ plan: "FREE", subscription: null });
  server.verifyIap.mockResolvedValue(granted);
  await start();
});
/** Opens the store sheet and lets `then` happen in it. */
async function buy(platform: "ios" | "android", then: () => void, owner = ANNA) {
  const [offer] = await iap.listOfferings("android");
  store.requestPurchase.mockImplementation(async () => { then(); });
  const pkg = platform === "android" ? offer! : { identifier: PRODUCT, productId: PRODUCT, priceLabel: "1", period: "monthly", tier: "INDIVIDUAL" } as const;
  return iap.purchasePackage("token", platform, pkg, undefined, owner).then(result => result, (error: any) => error);
}
const takeUp = (platform: "ios" | "android", owner = ANNA) => iap.takeUpOpenPurchase(platform, owner, () => "token");

describe("a purchase the store has not been paid for", () => {
  it("gives no plan and is not sent to the server; paid later, the next start takes it up once", async () => {
    expect(await buy("android", () => updated(bought("android", "pending")))).toMatchObject({ sale: { kind: "pending" } });
    expect(server.verifyIap).not.toHaveBeenCalled();
    expect(store.finishTransaction).not.toHaveBeenCalled();

    await start();
    store.getAvailablePurchases.mockResolvedValue([bought("android", "pending")]);
    await takeUp("android");
    expect(server.verifyIap).not.toHaveBeenCalled();

    await start();
    store.getAvailablePurchases.mockResolvedValue([bought("android", "purchased")]);
    await takeUp("android");
    expect(server.verifyIap.mock.calls).toEqual([["token", { provider: "google", receipt: "play-1", productId: PRODUCT }]]);
    expect(store.finishTransaction).toHaveBeenCalledOnce();

    await start();
    await takeUp("android");
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });

  it("is not sold a second time, and Restore says that it waits", async () => {
    store.getAvailablePurchases.mockResolvedValue([bought("android", "pending")]);
    expect(await buy("android", () => undefined)).toMatchObject({ sale: { kind: "pending" } });
    expect(store.requestPurchase).not.toHaveBeenCalled();
    expect(await iap.restorePurchases("token", "android")).toMatchObject({ effectiveTier: null, purchasePending: true, attentionRequired: false });
    expect(server.verifyIap).not.toHaveBeenCalled();
  });

  it("Ask to Buy on the iPhone: waits, and closing a second sheet does not forget it", async () => {
    expect(await buy("ios", () => failed({ code: "deferred-payment", productId: PRODUCT }))).toMatchObject({ sale: { kind: "pending" } });
    expect(await buy("ios", () => failed({ code: "user-cancelled", productId: PRODUCT }))).toMatchObject({ code: "user-cancelled" });
    await start();
    store.getAvailablePurchases.mockResolvedValue([bought("ios", "purchased")]);
    await takeUp("ios");
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });
});

describe("an app closed after paying", () => {
  const closedAfterPaying = async () => {
    void buy("ios", () => undefined);
    await vi.waitFor(() => expect(store.requestPurchase).toHaveBeenCalled());
    await start();
    store.getAvailablePurchases.mockResolvedValue([bought("ios", "purchased")]);
  };

  it("is taken up for the person who began it, never for another one", async () => {
    await closedAfterPaying();
    await takeUp("ios", BEN);
    await takeUp("ios", { ...BEN, userId: ANNA.userId });
    expect(store.getAvailablePurchases).toHaveBeenCalledOnce(); // the look before the sale
    expect(server.verifyIap).not.toHaveBeenCalled();
    await takeUp("ios");
    expect(server.verifyIap).toHaveBeenCalledOnce();
    expect(store.finishTransaction).toHaveBeenCalledOnce();
  });

  it.each([["no network", new Error("offline"), 2], ["a server error", status(503), 2], ["a session that ran out", status(401), 2], ["a store that is late", status(404), 2], ["another owner", status(409), 1]])(
    "after %s the next start asks again only where that can help", async (_what, error, asked) => {
      await closedAfterPaying();
      server.verifyIap.mockRejectedValue(error);
      await takeUp("ios");
      await start();
      await takeUp("ios");
      expect(server.verifyIap).toHaveBeenCalledTimes(asked);
      expect(store.finishTransaction).not.toHaveBeenCalled();
    });

  it("signed out meanwhile: nothing is sent, the note stays", async () => {
    await closedAfterPaying();
    await iap.takeUpOpenPurchase("ios", ANNA, () => null);
    expect(server.verifyIap).not.toHaveBeenCalled();
    await takeUp("ios");
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });

  it("an old note is dropped after 30 days", async () => {
    await closedAfterPaying();
    vi.useFakeTimers({ now: Date.now() + 31 * 86_400_000, toFake: ["Date"] });
    try { await takeUp("ios"); } finally { vi.useRealTimers(); }
    expect(server.verifyIap).not.toHaveBeenCalled();
  });
});

it("a sheet closed without buying, a refusal before it and a finished purchase leave no note", async () => {
  await buy("ios", () => failed({ code: "user-cancelled", productId: PRODUCT }));
  server.getIapEntitlement.mockResolvedValueOnce({ effectiveTier: "TEAM", provider: "stripe" });
  await buy("ios", () => undefined);
  expect(await buy("ios", () => updated(bought("ios", "purchased")))).toMatchObject({ receiptTier: "INDIVIDUAL" });
  await start();
  store.getAvailablePurchases.mockClear();
  await takeUp("ios");
  expect(store.getAvailablePurchases).not.toHaveBeenCalled();
});

it("a full disk does not stop the sale", async () => {
  const set = vi.spyOn(disk, "set").mockImplementation(() => { throw new Error("full"); });
  try { expect(await buy("ios", () => updated(bought("ios", "purchased")))).toMatchObject({ receiptTier: "INDIVIDUAL" }); } finally { set.mockRestore(); }
});
