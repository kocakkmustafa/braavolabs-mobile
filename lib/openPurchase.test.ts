import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

  it("Ask to Buy on the iPhone: waits a day for everybody on this phone, and closing a later sheet does not forget it", async () => {
    const ask = () => buy("ios", () => failed({ code: "deferred-payment", productId: PRODUCT }));
    expect(await ask()).toMatchObject({ sale: { kind: "pending", asked: true } });
    const here = (owner?: typeof ANNA) => iap.planSaleHere("token", "ios", owner);
    await start();
    // The App Store lists nothing of it.
    for (const [owner, sale] of [[ANNA, { kind: "pending", asked: true }], [BEN, { kind: "other-owner", waiting: true }], [undefined, { kind: "other-owner", waiting: true }]] as const) {
      expect(await here(owner)).toEqual(sale);
      expect(await iap.purchasePackage("token", "ios", { identifier: PRODUCT, productId: PRODUCT, priceLabel: "1", period: "monthly", tier: "INDIVIDUAL" }, undefined, owner)
        .catch(error => error)).toMatchObject({ sale });
    }
    expect(store.requestPurchase).toHaveBeenCalledOnce();
    // Nobody answered for a day: the request is over and the plan is for sale again.
    vi.useFakeTimers({ now: Date.now() + 25 * 3_600_000, toFake: ["Date"] });
    try {
      expect(await here(ANNA)).toEqual({ kind: "open" });
      expect(await buy("ios", () => failed({ code: "user-cancelled", productId: PRODUCT }))).toMatchObject({ code: "user-cancelled" });
    } finally { vi.useRealTimers(); }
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

describe("two people on one phone, one store account", () => {
  const paidNow = (platform: "ios" | "android", more: object = {}) => ({ ...bought(platform, "purchased"), transactionDate: Date.now(), ...more });
  const askThenApproved = async (platform: "ios" | "android" = "ios") => {
    await buy(platform, () => platform === "ios" ? failed({ code: "deferred-payment", productId: PRODUCT }) : updated(bought("android", "pending")));
    await start();
    store.requestPurchase.mockClear();
    store.getAvailablePurchases.mockResolvedValue([paidNow(platform)]);
  };

  it.each(["ios", "android"] as const)("what Anna began and is paid later goes to nobody else, %s", async platform => {
    await askThenApproved(platform);
    // Inside the day of an Ask to Buy request only the note speaks: it cannot know yet that it was approved.
    expect(await iap.planSaleHere("token", platform, BEN)).toEqual({ kind: "other-owner", ...(platform === "ios" ? { waiting: true } : {}) });
    expect(await buy(platform, () => undefined, BEN)).toMatchObject({ sale: { kind: "other-owner" } });
    expect(await iap.restorePurchases("token", platform, undefined, BEN)).toMatchObject({ otherOwner: true, effectiveTier: null, attentionRequired: false });
    // The same person in another workspace is somebody else too.
    expect(await iap.restorePurchases("token", platform, undefined, { ...ANNA, tenantId: BEN.tenantId })).toMatchObject({ otherOwner: true });
    expect(store.requestPurchase).not.toHaveBeenCalled();
    expect(server.verifyIap).not.toHaveBeenCalled();
    expect(store.finishTransaction).not.toHaveBeenCalled();
    // Back at Anna it is taken up.
    expect(await takeUp(platform)).toBe(true);
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });

  it("Anna's own Restore links it, and afterwards the server decides for everybody", async () => {
    await askThenApproved();
    expect(await iap.restorePurchases("token", "ios", undefined, ANNA)).not.toHaveProperty("otherOwner");
    expect(server.verifyIap).toHaveBeenCalledOnce();
    await takeUp("ios");
    server.verifyIap.mockReset().mockRejectedValue(status(409));
    expect(await buy("ios", () => undefined, BEN)).toMatchObject({ sale: { kind: "other-account" } });
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });

  it("an old chain that goes on with Anna's purchase is hers; a purchase nobody began here is asked at the server", async () => {
    await askThenApproved();
    store.getAvailablePurchases.mockResolvedValue([paidNow("ios", { originalTransactionDateIOS: 1 })]);
    expect(await iap.restorePurchases("token", "ios", undefined, BEN)).toMatchObject({ otherOwner: true });
    store.getAvailablePurchases.mockResolvedValue([bought("ios", "purchased")]);
    expect(await iap.restorePurchases("token", "ios", undefined, BEN)).not.toHaveProperty("otherOwner");
    // Without a date nothing proves that it is not hers.
    store.getAvailablePurchases.mockResolvedValue([paidNow("ios", { transactionDate: undefined })]);
    expect(await iap.restorePurchases("token", "ios", undefined, BEN)).toMatchObject({ otherOwner: true });
  });

  it("Ben's own later purchase is his, though Anna once left a sheet open", async () => {
    vi.useFakeTimers({ now: Date.now() - 3 * 86_400_000, toFake: ["Date"] });
    try {
      void buy("ios", () => undefined);
      await vi.waitFor(() => expect(store.requestPurchase).toHaveBeenCalled());
    } finally { vi.useRealTimers(); }
    await start();
    expect(await buy("ios", () => updated(paidNow("ios")), BEN)).toMatchObject({ receiptTier: "INDIVIDUAL" });
    store.getAvailablePurchases.mockResolvedValue([paidNow("ios")]);
    expect(await iap.restorePurchases("token", "ios", undefined, BEN)).not.toHaveProperty("otherOwner");
    // It is linked, so the server answers Anna's look, once.
    server.verifyIap.mockReset().mockRejectedValue(status(409));
    store.finishTransaction.mockClear();
    expect(await takeUp("ios")).toBe(true);
    expect(await takeUp("ios")).toBe(false);
    expect(server.verifyIap).toHaveBeenCalledOnce();
    expect(store.finishTransaction).not.toHaveBeenCalled();
  });

  it("a purchase the store still waits for is told as waiting, not as somebody's plan", async () => {
    await askThenApproved("android");
    store.getAvailablePurchases.mockResolvedValue([{ ...paidNow("android"), purchaseState: "pending" }]);
    expect(await iap.planSaleHere("token", "android", BEN)).toEqual({ kind: "other-owner", waiting: true });
    expect(await buy("android", () => undefined, BEN)).toMatchObject({ sale: { kind: "other-owner", waiting: true } });
  });

  it("Ben's older subscription that goes on stays his, though Anna left a sheet open before he bought", async () => {
    const day = 86_400_000;
    const at = async (daysAgo: number, act: () => Promise<unknown>) => {
      vi.useFakeTimers({ now: Date.now() - daysAgo * day, toFake: ["Date"] });
      try { await act(); } finally { vi.useRealTimers(); }
      await start();
    };
    const chain = (more: object = {}) => paidNow("ios", { originalTransactionDateIOS: Date.now() - 90 * day, ...more });
    await at(3, async () => {
      void buy("ios", () => undefined);
      await vi.waitFor(() => expect(store.requestPurchase).toHaveBeenCalled());
    });
    await at(2, () => buy("ios", () => updated(chain()), BEN));
    store.getAvailablePurchases.mockResolvedValue([chain()]);
    expect(await iap.restorePurchases("token", "ios", undefined, BEN)).not.toHaveProperty("otherOwner");
    // A new sheet he closes again takes nothing from him: neither while it is open nor afterwards.
    store.getAvailablePurchases.mockResolvedValue([]);
    expect(await buy("ios", () => failed({ code: "user-cancelled", productId: PRODUCT }), BEN)).toMatchObject({ code: "user-cancelled" });
    store.getAvailablePurchases.mockResolvedValue([chain({ transactionDate: Date.now() - day })]);
    await vi.waitFor(async () => expect(await iap.restorePurchases("token", "ios", undefined, BEN)).not.toHaveProperty("otherOwner"));
  });

  it.each(["purchase-error", "item-unavailable"])("a phone whose clock is wrong: Ben has what he just paid, after Anna's try ended with %s", async code => {
    vi.useFakeTimers({ now: Date.now() - 3 * 86_400_000, toFake: ["Date"] });
    try { await buy("ios", () => failed({ code, productId: PRODUCT })); } finally { vi.useRealTimers(); }
    await start();
    // The store's clock is two hours behind this phone.
    expect(await buy("ios", () => updated(paidNow("ios", { transactionDate: Date.now() - 7_200_000 })), BEN)).toMatchObject({ receiptTier: "INDIVIDUAL" });
    expect(server.verifyIap).toHaveBeenCalledOnce();
    // Only a try that may have been paid still counts as Anna's.
    store.getAvailablePurchases.mockResolvedValue([paidNow("ios", { transactionDate: Date.now() - 86_400_000 })]);
    expect(Boolean((await iap.restorePurchases("token", "ios", undefined, { tenantId: "t-c", userId: "c" })).otherOwner)).toBe(code === "purchase-error");
  });

  it("an Ask to Buy request is noted although its beginning could not be written", async () => {
    await buy("ios", () => { disk.clear(); failed({ code: "deferred-payment", productId: PRODUCT }); });
    await start();
    expect(await iap.planSaleHere("token", "ios", ANNA)).toEqual({ kind: "pending", asked: true });
  });

  it("a plan that is there is not asked about again because the store was slow to hear it", async () => {
    await askThenApproved();
    store.finishTransaction.mockRejectedValue(new Error("store"));
    expect(await takeUp("ios")).toBe(true);
    expect(await takeUp("ios")).toBe(false);
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });

  it("the store reports Anna's old purchase while Ben's sheet is open: it is not his", async () => {
    vi.useFakeTimers({ now: Date.now() - 3 * 86_400_000, toFake: ["Date"] });
    let old: object;
    try {
      void buy("ios", () => undefined);
      await vi.waitFor(() => expect(store.requestPurchase).toHaveBeenCalled());
      old = paidNow("ios");
    } finally { vi.useRealTimers(); }
    await start();
    expect(await buy("ios", () => updated(old), BEN)).toMatchObject({ sale: { kind: "other-owner" } });
    expect(server.verifyIap).not.toHaveBeenCalled();
    expect(store.finishTransaction).not.toHaveBeenCalled();
  });
});

it.each([
  ["APPLE_SEAT_NOT_A_PURCHASE", "given-seat"], ["GOOGLE_PURCHASE_REPLACED", "replaced"], ["IAP_NOT_ELIGIBLE", "support"],
  ["IAP_OTHER_ACCOUNT", "other-account"], [undefined, "other-account"],
])("a refusal of the server names its reason: %s", async (code, kind) => {
  store.getAvailablePurchases.mockResolvedValue([bought("ios", "purchased")]);
  server.verifyIap.mockRejectedValue(Object.assign(status(409), { code }));
  expect(await buy("ios", () => undefined)).toMatchObject({ sale: { kind } });
  expect(store.requestPurchase).not.toHaveBeenCalled();
  const restored = await iap.restorePurchases("token", "ios", undefined, ANNA);
  expect(restored).toMatchObject(kind === "given-seat" ? { givenSeat: true, attentionRequired: false } : { attentionRequired: true });
});

it("the screen shows what the store still waits for, and a silent store is no answer", async () => {
  const here = () => iap.planSaleHere("token", "android", ANNA);
  expect(await here()).toEqual({ kind: "open" });
  store.getAvailablePurchases.mockResolvedValue([bought("android", "pending")]);
  expect(await here()).toEqual({ kind: "pending" });
  store.getAvailablePurchases.mockRejectedValue(new Error("busy"));
  expect(await here()).toEqual({ kind: "open" });
  server.getIapEntitlement.mockResolvedValue({ effectiveTier: "TEAM", provider: "stripe" });
  expect(await here()).toMatchObject({ kind: "paid", place: "web" });
});

describe("what the purchase itself carries (EXPO_PUBLIC_PURCHASE_ACCOUNT_TOKEN)", () => {
  // SHA-256 of "braavo.purchase-account.v1\nt-anna\nanna", as the server would make it.
  const tokenOf = (owner: typeof ANNA) => {
    const h = createHash("sha256").update(`braavo.purchase-account.v1\n${owner.tenantId}\n${owner.userId}`).digest("hex");
    const at = (i: number, or: number, and: number) => ((parseInt(h.slice(i, i + 2), 16) & and) | or).toString(16);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${at(12, 0x80, 0x0f)}${h.slice(14, 16)}-${at(16, 0x80, 0x3f)}${h.slice(18, 20)}-${h.slice(20, 32)}`;
  };
  const FIELD = { ios: "appAccountToken", android: "obfuscatedAccountIdAndroid" } as const;
  /** Bought just now, carried in the way the store gives it back. */
  const carrying = (platform: "ios" | "android", owner: typeof ANNA, more: object = {}) =>
    ({ ...bought(platform, "purchased"), transactionDate: Date.now(), [FIELD[platform]]: platform === "ios" ? tokenOf(owner).toUpperCase() : tokenOf(owner), ...more });
  const sent = (platform: "ios" | "android") => {
    const { request } = store.requestPurchase.mock.calls.at(-1)![0];
    return platform === "ios" ? request.apple.appAccountToken : request.google.obfuscatedAccountId;
  };
  beforeEach(() => { vi.stubEnv("EXPO_PUBLIC_PURCHASE_ACCOUNT_TOKEN", "1"); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it.each(["ios", "android"] as const)("a purchase carries the token of who buys and where: a UUID, always the same, %s", async platform => {
    expect(await buy(platform, () => updated(carrying(platform, ANNA)))).toMatchObject({ receiptTier: "INDIVIDUAL" });
    expect(sent(platform)).toBe(tokenOf(ANNA));
    expect(sent(platform)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await buy(platform, () => updated(carrying(platform, { ...ANNA, tenantId: "t-2" })), { ...ANNA, tenantId: "t-2" })).toMatchObject({ receiptTier: "INDIVIDUAL" });
    expect(sent(platform)).toBe(tokenOf({ ...ANNA, tenantId: "t-2" }));
    expect(new Set([tokenOf(ANNA), tokenOf(BEN), sent(platform)]).size).toBe(3);
  });

  it.each(["ios", "android"] as const)("Anna's purchase goes to nobody else on a phone that has no note of it, %s", async platform => {
    store.getAvailablePurchases.mockResolvedValue([carrying(platform, ANNA)]);
    expect(await buy(platform, () => undefined, BEN)).toMatchObject({ sale: { kind: "other-owner" } });
    expect(store.requestPurchase).not.toHaveBeenCalled();
    expect(await iap.planSaleHere("token", platform, BEN)).toEqual({ kind: "other-owner" });
    expect(await iap.restorePurchases("token", platform, undefined, BEN)).toMatchObject({ effectiveTier: null, otherOwner: true });
    expect(server.verifyIap).not.toHaveBeenCalled();
    expect(await iap.restorePurchases("token", platform, undefined, ANNA)).not.toMatchObject({ otherOwner: true });
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });

  it("the store answers Ben's sheet with what Anna just bought: it is not his", async () => {
    expect(await buy("ios", () => updated(carrying("ios", ANNA)), BEN)).toMatchObject({ sale: { kind: "other-owner" } });
    expect(server.verifyIap).not.toHaveBeenCalled();
    expect(store.finishTransaction).not.toHaveBeenCalled();
  });

  it("Ben's own is his, whatever an open note of Anna says", async () => {
    await buy("ios", () => failed({ code: "purchase-error", productId: PRODUCT }), ANNA);
    store.getAvailablePurchases.mockResolvedValue([carrying("ios", BEN)]);
    await iap.restorePurchases("token", "ios", undefined, BEN);
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });

  it("Anna's subscription that is over stands in nobody's way: the server says whose the chain is", async () => {
    store.getAvailablePurchases.mockResolvedValue([carrying("ios", ANNA, { expirationDateIOS: Date.now() - 1000 })]);
    server.verifyIap.mockRejectedValueOnce(status(404));
    expect(await buy("ios", () => updated(carrying("ios", BEN)), BEN)).toMatchObject({ receiptTier: "INDIVIDUAL" });
  });

  it("without the switch no purchase carries one and none is read; without a person none is made", async () => {
    await buy("ios", () => updated(bought("ios", "purchased")), null as never);
    expect(sent("ios")).toBeUndefined();
    vi.stubEnv("EXPO_PUBLIC_PURCHASE_ACCOUNT_TOKEN", "true");
    await buy("ios", () => updated(carrying("ios", BEN)));
    expect(store.requestPurchase.mock.calls.at(-1)![0]).toEqual({ type: "subs", request: { apple: { sku: PRODUCT } } });
    expect(server.verifyIap).toHaveBeenCalled();
    server.verifyIap.mockClear();
    store.getAvailablePurchases.mockResolvedValue([carrying("ios", BEN)]);
    await iap.restorePurchases("token", "ios", undefined, ANNA);
    expect(server.verifyIap).toHaveBeenCalledOnce();
  });
});
