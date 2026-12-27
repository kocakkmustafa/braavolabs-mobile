import { beforeEach, describe, expect, it, vi } from "vitest";

// Nobody pays twice for the plan: what the server and the store say is asked before the native sheet opens.
const store = vi.hoisted(() => ({
  initConnection: vi.fn(), purchaseUpdatedListener: vi.fn(), purchaseErrorListener: vi.fn(), fetchProducts: vi.fn(),
  requestPurchase: vi.fn(), finishTransaction: vi.fn(), getAvailablePurchases: vi.fn(),
}));
const server = vi.hoisted(() => ({ verifyIap: vi.fn(), getIapEntitlement: vi.fn(), billingSubscription: vi.fn() }));
vi.mock("expo-iap", () => store);
vi.mock("./api", () => ({ api: server }));
vi.mock("./iapConfig", () => ({ ANDROID_IAP_ENABLED: true }));

const PRODUCT = "com.braavolabs.individual.monthly";
const PKG = { identifier: PRODUCT, productId: PRODUCT, priceLabel: "TRY 1", period: "monthly", tier: "INDIVIDUAL" } as const;
const FUTURE = "2099-09-01T00:00:00.000Z";
const none = { effectiveTier: null, expiresAt: null, provider: null, autoRenew: null, hasManualReview: false, status: "inactive" };
const free = { plan: "MANUAL_REVIEW", stripeCustomerId: null, subscription: null };
const inactive = { outcome: "inactive", receiptTier: null, effectiveTier: null, providerStatus: "inactive", expiresAt: null };
const granted = { outcome: "granted", receiptTier: "INDIVIDUAL", effectiveTier: "INDIVIDUAL", providerStatus: "active", expiresAt: FUTURE };
const chain = (id: string, original: string, at: number, more = {}) => ({
  platform: "ios", store: "apple", productId: PRODUCT, transactionId: id, originalTransactionIdentifierIOS: original,
  transactionDate: at, purchaseState: "purchased", ownershipTypeIOS: "purchased", ...more,
});

let iap: typeof import("./iap");
beforeEach(async () => {
  vi.resetModules();
  for (const fn of [...Object.values(store), ...Object.values(server)]) fn.mockReset();
  store.initConnection.mockResolvedValue(true);
  store.getAvailablePurchases.mockResolvedValue([]);
  // The person closes the sheet: enough to see that it was opened.
  store.requestPurchase.mockRejectedValue(Object.assign(new Error("closed"), { code: "user-cancelled" }));
  server.getIapEntitlement.mockResolvedValue(none);
  server.billingSubscription.mockResolvedValue(free);
  server.verifyIap.mockResolvedValue(inactive);
  iap = await import("./iap");
});
const buy = () => iap.purchasePackage("token", "ios", PKG).then(() => null, (error: any) => error);

describe("before the store sheet of the iPhone opens", () => {
  it.each([
    ["the web", { effectiveTier: "INDIVIDUAL", provider: "stripe", expiresAt: FUTURE, autoRenew: true, status: "active" }, { place: "web", grace: false, endsAt: null }],
    ["this store", { effectiveTier: "TEAM", provider: "apple", expiresAt: FUTURE, autoRenew: true, status: "active" }, { place: "store", tier: "TEAM" }],
    ["another store", { effectiveTier: "INDIVIDUAL", provider: "google", expiresAt: FUTURE, autoRenew: true }, { place: "other-store" }],
    ["a place an old server does not name", { effectiveTier: "INDIVIDUAL" }, { place: "unknown" }],
    ["the web, in grace", { effectiveTier: "INDIVIDUAL", provider: "stripe", expiresAt: "2000-01-01T00:00:00.000Z", autoRenew: true, status: "in_grace_period" }, { grace: true, endsAt: null }],
    ["the web, cancelled and still running", { effectiveTier: "INDIVIDUAL", provider: "stripe", expiresAt: FUTURE, autoRenew: false, status: "active" }, { endsAt: FUTURE }],
  ])("does not sell to a workspace whose plan is paid in %s", async (_where, entitlement, sale) => {
    server.getIapEntitlement.mockResolvedValue({ ...none, ...entitlement });
    const error = await buy();
    expect(store.requestPurchase).not.toHaveBeenCalled();
    expect(error).toMatchObject({ sale: { kind: "paid", ...sale } });
  });

  it.each(["active", "trialing", "past_due", "incomplete"])("does not sell beside a web subscription our records do not count (%s)", async status => {
    server.billingSubscription.mockResolvedValue({ ...free, subscription: { id: "sub", status, currentPeriodEnd: FUTURE, cancelAtPeriodEnd: false } });
    expect(await buy()).toMatchObject({ sale: { kind: "paid", place: "web" } });
    expect(store.requestPurchase).not.toHaveBeenCalled();
  });

  it.each([
    ["a plan from before the records", {}, { plan: "INDIVIDUAL" }, { kind: "paid", tier: "INDIVIDUAL", place: "unknown" }],
    ["an old plan support has to place", { hasManualReview: true }, {}, { kind: "support" }],
    ["a paid plan the server cannot name", { unrecordedPlan: true }, {}, { kind: "support" }],
  ])("does not sell beside %s", async (_what, entitlement, subscription, sale) => {
    server.getIapEntitlement.mockResolvedValue({ ...none, ...entitlement });
    server.billingSubscription.mockResolvedValue({ ...free, ...subscription });
    expect(await buy()).toMatchObject({ sale });
    expect(store.requestPurchase).not.toHaveBeenCalled();
  });

  it.each(["canceled", "incomplete_expired", "unpaid"])("sells again when the plan has ended (%s)", async status => {
    server.billingSubscription.mockResolvedValue({ ...free, subscription: { id: "sub", status, currentPeriodEnd: "2000-01-01T00:00:00.000Z", cancelAtPeriodEnd: false } });
    expect(await buy()).toMatchObject({ code: "user-cancelled" });
    expect(store.requestPurchase).toHaveBeenCalledOnce();
  });

  it.each([
    ["no network", () => server.getIapEntitlement.mockRejectedValue(new Error("offline"))],
    ["a server error", () => server.getIapEntitlement.mockRejectedValue(Object.assign(new Error("x"), { status: 503 }))],
    ["an unreadable answer", () => server.getIapEntitlement.mockResolvedValue({})],
    ["an empty answer", () => server.getIapEntitlement.mockResolvedValue(null)],
    ["an unknown plan", () => server.getIapEntitlement.mockResolvedValue({ effectiveTier: "GOLD" })],
    ["no answer about the web subscription", () => server.billingSubscription.mockRejectedValue(new Error("offline"))],
    ["an unreadable web subscription", () => server.billingSubscription.mockResolvedValue({})],
    ["no answer of the store", () => store.getAvailablePurchases.mockRejectedValue(new Error("store"))],
    ["an earlier purchase that cannot be checked", () => {
      store.getAvailablePurchases.mockResolvedValue([chain("2", "1", 2)]);
      server.verifyIap.mockRejectedValue(Object.assign(new Error("x"), { status: 500 }));
    }],
  ])("does not sell without an answer: %s; the next try works", async (_why, fail) => {
    fail();
    expect(await buy()).toMatchObject({ sale: { kind: "unread" } });
    expect(store.requestPurchase).not.toHaveBeenCalled();
    store.getAvailablePurchases.mockResolvedValue([]);
    server.getIapEntitlement.mockResolvedValue(none);
    server.billingSubscription.mockResolvedValue(free);
    await buy();
    expect(store.requestPurchase).toHaveBeenCalledOnce();
  });

  it("does not sell in a second workspace what the store would add to the first one", async () => {
    store.getAvailablePurchases.mockResolvedValue([chain("2", "1", 2)]);
    server.verifyIap.mockRejectedValue(Object.assign(new Error("linked"), { status: 409 }));
    expect(await buy()).toMatchObject({ sale: { kind: "other-account" } });
    expect(store.requestPurchase).not.toHaveBeenCalled();
    // Ended subscriptions are asked too: a new purchase continues them.
    expect(store.getAvailablePurchases).toHaveBeenCalledWith({ alsoPublishToEventListenerIOS: false, onlyIncludeActiveItemsIOS: false });
  });

  it("takes up a paid purchase nobody told the server about, instead of selling another", async () => {
    const paid = chain("2", "1", 2);
    store.getAvailablePurchases.mockResolvedValue([paid]);
    server.verifyIap.mockImplementation(async () => {
      server.getIapEntitlement.mockResolvedValue({ ...none, effectiveTier: "INDIVIDUAL", provider: "apple", expiresAt: FUTURE, autoRenew: true });
      return granted;
    });
    expect(await buy()).toMatchObject({ sale: { kind: "paid", place: "store" } });
    expect(store.requestPurchase).not.toHaveBeenCalled();
    expect(store.finishTransaction).toHaveBeenCalledWith({ purchase: paid, isConsumable: false });
  });

  it("asks once per subscription, with its newest purchase, and skips what is no purchase of this account", async () => {
    store.getAvailablePurchases.mockResolvedValue([
      chain("12", "10", 12), chain("11", "10", 11), chain("21", "20", 1, { ownershipTypeIOS: "familyShared" }),
      chain("31", "30", 1, { productId: "com.braavolabs.something.else" }),
    ]);
    await buy();
    expect(server.verifyIap.mock.calls.map(call => call[1].receipt)).toEqual(["12"]);
    expect(store.requestPurchase).toHaveBeenCalledOnce();
  });
});
