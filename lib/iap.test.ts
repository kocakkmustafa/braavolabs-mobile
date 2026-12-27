import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const iapMock = vi.hoisted(() => ({
  initConnection: vi.fn().mockResolvedValue(true),
  purchaseUpdatedListener: vi.fn(),
  purchaseErrorListener: vi.fn(),
  fetchProducts: vi.fn(),
  requestPurchase: vi.fn(),
  finishTransaction: vi.fn().mockResolvedValue(undefined),
  getAvailablePurchases: vi.fn(),
  emitPurchase: (_purchase: unknown) => {},
  emitPurchaseError: (_error: unknown) => {},
}));

let purchaseUpdatedCallback: ((purchase: Purchase) => void) | null = null;
type PurchaseErrorFixture = {
  code?: string;
  message?: string;
  productId?: string;
  productIds?: string[];
};

let purchaseErrorCallback: ((error: PurchaseErrorFixture) => void) | null = null;

iapMock.purchaseUpdatedListener.mockImplementation((callback) => {
  purchaseUpdatedCallback = callback as (purchase: Purchase) => void;
  return { remove: vi.fn() };
});
iapMock.purchaseErrorListener.mockImplementation((callback) => {
  purchaseErrorCallback = callback as (error: PurchaseErrorFixture) => void;
  return { remove: vi.fn() };
});
iapMock.emitPurchase = (value: unknown) => {
  if (!purchaseUpdatedCallback) throw new Error("purchaseUpdatedListener is not attached");
  purchaseUpdatedCallback(value as Purchase);
};
iapMock.emitPurchaseError = (value: unknown) => {
  if (!purchaseErrorCallback) throw new Error("purchaseErrorListener is not attached");
  purchaseErrorCallback(value as PurchaseErrorFixture);
};
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("expo-iap", () => iapMock);
// Android sales are off in the shipped build (lib/iapConfig.ts); these tests keep
// exercising the dormant Android purchase paths, so they run with the switch on.
vi.mock("./iapConfig", () => ({ ANDROID_IAP_ENABLED: true }));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Pressable: () => null,
  ScrollView: () => null,
  Text: () => null,
  View: () => null,
}));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));
vi.mock("expo-router", () => ({ router: { replace: vi.fn() } }));
vi.mock("./store", () => ({ useAppStore: vi.fn() }));
vi.mock("./safeOpenUrl", () => ({ openExternalUrl: vi.fn() }));
vi.mock("../components/GlassCard", () => ({ GlassCard: () => null }));
vi.mock("../components/Button", () => ({ Button: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("./theme", () => ({
  colors: new Proxy({}, { get: () => "#000" }),
  gradients: {},
  radii: { pill: 999, lg: 16 },
}));
vi.mock("./i18n", () => ({
  t: (key: string) => key,
  useT: () => (key: string) => key,
  formatDate: (value: string) => value,
}));

const verifyIap = vi.hoisted(() => vi.fn());
const getIapEntitlement = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ api: { verifyIap, getIapEntitlement } }));
// These tests are about the store's events. Whether the plan may be sold at all: planSale.test.ts.
vi.mock("./planSale", async original => ({ ...await original<typeof import("./planSale")>(), readPlanSale: async () => ({ kind: "open" }) }));

import type { Purchase } from "expo-iap";
import { authoritativePriceSummary, restoreFeedbackKeys } from "../app/settings/plans";
import {
  LEGACY_SUBSCRIPTION_SKU_MAP,
  NEW_SALE_SUBSCRIPTION_SKUS,
  ensureIapReady,
  legacyRestorePlanForProduct,
  listOfferings,
  purchasePackage,
  restorePurchases,
  sortPurchasesForRestore,
  tierFromProduct,
  type OfferingPackage,
} from "./iap";
import type { IapVerifyResponse } from "./api";

const plansScreen = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../app/settings/plans.tsx"),
  "utf8",
);
const iapSource = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "iap.ts"),
  "utf8",
);
const dashboardScreen = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../app/(tabs)/index.tsx"),
  "utf8",
);
const companiesScreen = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../app/(tabs)/companies.tsx"),
  "utf8",
);
const settingsScreen = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../app/settings/index.tsx"),
  "utf8",
);
const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../app");

function sourceFilesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return sourceFilesUnder(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const ACTIVE_FUTURE = "2099-09-01T00:00:00.000Z";
const EXPIRED_PAST = "2000-01-01T00:00:00.000Z";
type VerifyFixture = IapVerifyResponse;
type GrantedFixture = Extract<VerifyFixture, { outcome: "granted" }>;
type ManualReviewFixture = Extract<VerifyFixture, { outcome: "manual_review" }>;
type InactiveFixture = Extract<VerifyFixture, { outcome: "inactive" }>;

function granted(overrides: Partial<GrantedFixture> = {}): GrantedFixture {
  return {
    outcome: "granted",
    receiptTier: "INDIVIDUAL",
    effectiveTier: "INDIVIDUAL",
    providerStatus: "active",
    expiresAt: ACTIVE_FUTURE,
    ...overrides,
  };
}

function manualReview(
  reviewCaseId: string,
  overrides: Partial<ManualReviewFixture> = {},
): ManualReviewFixture {
  return {
    outcome: "manual_review",
    receiptTier: null,
    effectiveTier: null,
    providerStatus: "active",
    expiresAt: ACTIVE_FUTURE,
    reviewCaseId,
    ...overrides,
  };
}

function inactive(overrides: Partial<InactiveFixture> = {}): InactiveFixture {
  return {
    outcome: "inactive",
    receiptTier: null,
    effectiveTier: null,
    providerStatus: "inactive",
    expiresAt: null,
    ...overrides,
  };
}

function purchase(
  productId: string,
  transactionId: string,
  transactionDate: number,
  platform: "ios" | "android" = "ios",
): Purchase {
  return platform === "android"
    ? ({ productId, purchaseToken: transactionId, transactionDate, platform } as unknown as Purchase)
    : ({ productId, transactionId, transactionDate, platform } as unknown as Purchase);
}

const INDIVIDUAL_PACKAGE = {
  identifier: "individual-monthly",
  productId: "com.braavolabs.individual.monthly",
  priceLabel: "$19.00",
  period: "monthly",
  tier: "INDIVIDUAL",
} as const;

function offering(priceLabel: string): OfferingPackage {
  return {
    identifier: "com.braavolabs.individual.monthly",
    productId: "com.braavolabs.individual.monthly",
    priceLabel,
    period: "monthly",
    tier: "INDIVIDUAL",
  };
}

async function dispatchIndividualPurchase() {
  const dispatchCount = iapMock.requestPurchase.mock.calls.length;
  iapMock.requestPurchase.mockResolvedValue([]);
  const result = purchasePackage("token", "ios", INDIVIDUAL_PACKAGE);
  await vi.waitFor(() => expect(iapMock.requestPurchase).toHaveBeenCalledTimes(dispatchCount + 1));
  return { result };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  iapMock.finishTransaction.mockResolvedValue(undefined);
  iapMock.getAvailablePurchases.mockResolvedValue([]);
  verifyIap.mockResolvedValue(granted());
  getIapEntitlement.mockResolvedValue({ effectiveTier: "INDIVIDUAL" });
});

describe("Plans intent before native dispatch", () => {
  it.each(["purchase", "restore"])("drops detached %s and releases the operation lock", async action => {
    const detached = new Error("detached");
    let active = true;
    const check = () => { if (!active) throw detached; };
    if (action === "purchase") iapMock.requestPurchase.mockRejectedValueOnce(new Error("unexpected dispatch"));
    iapMock.getAvailablePurchases.mockResolvedValue([]);
    const pending = action === "purchase"
      ? purchasePackage("token", "ios", INDIVIDUAL_PACKAGE, check)
      : restorePurchases("token", "ios", check);
    active = false;
    await expect(pending).rejects.toBe(detached);
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();
    expect(iapMock.getAvailablePurchases).not.toHaveBeenCalled();
    expect(getIapEntitlement).not.toHaveBeenCalled();
    await restorePurchases("token", "ios");
    expect(iapMock.getAvailablePurchases).toHaveBeenCalledOnce();
    iapMock.requestPurchase.mockReset();
  });
});

describe("canonical mobile catalog", () => {
  it("offers exactly the approved Individual monthly identity", () => {
    expect(NEW_SALE_SUBSCRIPTION_SKUS).toEqual(["com.braavolabs.individual.monthly"]);
    expect(tierFromProduct(NEW_SALE_SUBSCRIPTION_SKUS[0])).toBe("INDIVIDUAL");
    expect(() => tierFromProduct("com.braavolabs.team.monthly")).toThrow(/unknown product/i);
    expect(() => tierFromProduct("com.braavolabs.creator.monthly")).toThrow(/unknown product/i);
  });

  it("renders only store-authoritative prices and keeps no-inference/BYOK truth through i18n", () => {
    expect(plansScreen).not.toContain('t("plans.catalogTruth")');
    expect(plansScreen).toContain("authoritativePriceSummary(packages)");
    expect(plansScreen).toContain("pkg.priceLabel");
    expect(plansScreen).toContain('t("plans.inferenceNotIncluded")');
    expect(plansScreen).toContain('t("plans.byokLocalCost")');
    expect(plansScreen).toContain('t("plans.perMonth")');
    expect(plansScreen).not.toMatch(/TEAM|teamPeriod|active seat/i);
    expect(plansScreen).not.toMatch(/\$(?:19|39)\b|Individual \$19|Inference is not included|active seat \/ month/);
    expect(plansScreen).not.toMatch(/tier === "(?:CREATOR|PRO|BUSINESS|ENTERPRISE)"/);
  });

  it("derives the Individual store price verbatim", () => {
    expect(authoritativePriceSummary([offering("₺749,99")])).toBe("INDIVIDUAL ₺749,99");
  });

  it("fails closed for blank, duplicate, unknown, or absent offerings", () => {
    expect(authoritativePriceSummary([])).toBeNull();
    expect(authoritativePriceSummary([offering("   ")])).toBeNull();
    expect(
      authoritativePriceSummary([
        offering("€19,99"),
        offering("€19,99"),
      ]),
    ).toBeNull();
    expect(
      authoritativePriceSummary([
        { ...offering("$99"), tier: "TEAM" as OfferingPackage["tier"] },
      ]),
    ).toBeNull();
  });

  it("rejects every non-approved package before initialization or side effects", async () => {
    for (const [productId, tier, period] of [
      ["com.braavolabs.team.monthly", "TEAM", "monthly"],
      ["com.braavolabs.team.yearly", "TEAM", "monthly"],
      ["com.braavolabs.creator.monthly", "INDIVIDUAL", "monthly"],
      ["com.braavolabs.pro.monthly", "TEAM", "monthly"],
      ["com.braavolabs.business.monthly", "INDIVIDUAL", "monthly"],
      ["com.braavolabs.enterprise.monthly", "INDIVIDUAL", "monthly"],
      ["com.braavolabs.individual.monthly", "INDIVIDUAL", "yearly"],
      ["unknown.sku", "INDIVIDUAL", "monthly"],
    ] as const) {
      await expect(purchasePackage("token", "ios", {
        identifier: productId,
        productId,
        priceLabel: "$1",
        period: period as OfferingPackage["period"],
        tier: tier as OfferingPackage["tier"],
      })).rejects.toThrow(/one-SKU subscription catalog/i);
    }
    expect(iapMock.initConnection).not.toHaveBeenCalled();
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("keeps authenticated web entries on app.braavolabs.com and Help on the shared support email", () => {
    const settingsOpenWebStart = settingsScreen.indexOf('title={t("settings.openWeb")}');
    const settingsOpenWebEnd = settingsScreen.indexOf("/>", settingsOpenWebStart);
    const settingsOpenWebRow = settingsScreen.slice(settingsOpenWebStart, settingsOpenWebEnd + 2);
    const settingsSupportStart = settingsScreen.indexOf('title={t("settings.helpSupport")}');
    const settingsSupportEnd = settingsScreen.indexOf("/>", settingsSupportStart);
    const settingsSupportRow = settingsScreen.slice(settingsSupportStart, settingsSupportEnd + 2);

    expect(settingsOpenWebStart).toBeGreaterThan(-1);
    expect(settingsSupportStart).toBeGreaterThan(-1);

    const authenticatedCallsites = [
      dashboardScreen.match(/const WEB_DASHBOARD_URL = "[^"]+";/)?.[0] ?? "",
      companiesScreen.match(/const WEB_DASHBOARD_URL = "[^"]+";/)?.[0] ?? "",
      settingsOpenWebRow,
    ];

    expect(authenticatedCallsites).toHaveLength(3);
    for (const callsite of authenticatedCallsites) {
      expect(callsite).toContain("https://app.braavolabs.com");
      expect(callsite).not.toMatch(/https:\/\/(?:www\.)?braavolabs\.com\/(?:login|billing)/);
    }
    expect(plansScreen).toContain("openExternalUrl(STORE_SUBSCRIPTIONS_URL)");
    expect(plansScreen).not.toContain("https://app.braavolabs.com/settings?tab=billing");

    expect(settingsOpenWebRow).toContain('subtitle="app.braavolabs.com"');
    expect(settingsSupportRow).toContain('subtitle="support@yulalab.com"');
    expect(settingsSupportRow).toContain('Linking.openURL("mailto:support@yulalab.com")');

    const publicAuthenticatedLiterals = sourceFilesUnder(APP_ROOT).flatMap((path) => {
      const contents = readFileSync(path, "utf8");
      return [...contents.matchAll(/https:\/\/(?:www\.)?braavolabs\.com\/(?:login|billing|settings\?tab=billing)(?=[/?#"'])/g)]
        .map((match) => `${path}:${match[0]}`);
    });
    expect(publicAuthenticatedLiterals).toEqual([]);
  });

  it.each(["ios", "android"] as const)("fetches only the new-sale snapshot on %s and drops a store response outside it", async (platform) => {
    iapMock.fetchProducts.mockResolvedValue([
      {
        id: NEW_SALE_SUBSCRIPTION_SKUS[0],
        displayPrice: "TRY 749,99",
        platform,
        subscriptionOffers: platform === "android"
          ? [{ displayPrice: "TRY 749,99", offerTokenAndroid: "offer-individual" }]
          : undefined,
      },
      { id: NEW_SALE_SUBSCRIPTION_SKUS[0], displayPrice: "duplicate", platform },
      { id: "com.braavolabs.team.monthly", displayPrice: "$39.00", platform },
      { id: "com.braavolabs.creator.monthly", displayPrice: "$19.00", platform },
    ]);
    const offerings = await listOfferings(platform);
    expect(iapMock.fetchProducts).toHaveBeenCalledWith({ skus: [...NEW_SALE_SUBSCRIPTION_SKUS], type: "subs" });
    expect(offerings.map(({ productId, tier, period }) => ({ productId, tier, period }))).toEqual([
      { productId: NEW_SALE_SUBSCRIPTION_SKUS[0], tier: "INDIVIDUAL", period: "monthly" },
    ]);
  });

  it("uses only the Android offer token returned for the exact Individual product", async () => {
    iapMock.fetchProducts.mockResolvedValue([{
      id: "com.braavolabs.individual.monthly",
      displayPrice: "TRY 749,99",
      platform: "android",
      subscriptionOffers: [{ displayPrice: "TRY 749,99", offerTokenAndroid: "offer-individual" }],
    }]);
    const [pkg] = await listOfferings("android");
    iapMock.requestPurchase.mockResolvedValue([]);
    const pending = purchasePackage("token", "android", pkg!);
    await vi.waitFor(() => expect(iapMock.requestPurchase).toHaveBeenCalledOnce());
    expect(iapMock.requestPurchase).toHaveBeenCalledWith({
      type: "subs",
      request: { google: {
        skus: ["com.braavolabs.individual.monthly"],
        subscriptionOffers: [{
          sku: "com.braavolabs.individual.monthly",
          offerToken: "offer-individual",
        }],
      } },
    });
    iapMock.emitPurchase(purchase("com.braavolabs.individual.monthly", "play-token", 10, "android"));
    await expect(pending).resolves.toMatchObject({ receiptTier: "INDIVIDUAL" });
  });

  it("drops iOS offerings whose store-authoritative price is blank", async () => {
    iapMock.fetchProducts.mockResolvedValue([{
      id: "com.braavolabs.individual.monthly",
      displayPrice: "   ",
      platform: "ios",
    }]);
    await expect(listOfferings("ios")).resolves.toEqual([]);
  });

  it.each([
    [undefined, "$19.00"],
    ["", "$19.00"],
    ["   ", "$19.00"],
    ["offer-individual", "   "],
  ])("drops Android offerings with unusable token/price: %s / %s", async (offerTokenAndroid, displayPrice) => {
    iapMock.fetchProducts.mockResolvedValue([{
      id: "com.braavolabs.individual.monthly",
      displayPrice: "$19.00",
      platform: "android",
      subscriptionOffers: offerTokenAndroid === undefined
        ? []
        : [{ displayPrice, offerTokenAndroid }],
    }]);
    await expect(listOfferings("android")).resolves.toEqual([]);
    await expect(purchasePackage("token", "android", {
      ...INDIVIDUAL_PACKAGE,
      offerToken: offerTokenAndroid,
    })).rejects.toThrow(/canonical subscription catalog/i);
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();
  });

  it("rejects an Android offer token not fetched for the exact product", async () => {
    iapMock.fetchProducts.mockResolvedValue([{
      id: "com.braavolabs.individual.monthly",
      displayPrice: "$19.00",
      platform: "android",
      subscriptionOffers: [{ displayPrice: "$19.00", offerTokenAndroid: "store-token" }],
    }]);
    const [pkg] = await listOfferings("android");
    await expect(purchasePackage("token", "android", {
      ...pkg!,
      offerToken: "forged-token",
    })).rejects.toThrow(/canonical subscription catalog/i);
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();
  });

  it("rejects checkout tampering before opening a store sheet", async () => {
    await expect(
      purchasePackage("token", "ios", {
        identifier: "tampered",
        productId: "com.braavolabs.creator.monthly",
        priceLabel: "$19.00",
        period: "monthly",
        tier: "INDIVIDUAL",
      }),
    ).rejects.toThrow(/canonical subscription catalog/i);
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();
  });

  it("treats requestPurchase as dispatch-only and resolves from the exact listener event", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    let settled = false;
    void pending.then(
      () => { settled = true; },
      () => { settled = true; },
    );

    await Promise.resolve();
    expect(settled).toBe(false);
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();

    const tx = purchase("com.braavolabs.individual.monthly", "tx-listener", 10);
    iapMock.emitPurchase(tx);

    await expect(pending).resolves.toEqual({
      receiptTier: "INDIVIDUAL",
      effectiveTier: "INDIVIDUAL",
      expiresAt: ACTIVE_FUTURE,
    });
    expect(verifyIap).toHaveBeenCalledTimes(1);
    expect(verifyIap).toHaveBeenCalledWith("token", {
      provider: "apple",
      receipt: "tx-listener",
      productId: "com.braavolabs.individual.monthly",
    });
    expect(iapMock.finishTransaction).toHaveBeenCalledTimes(1);
    expect(iapMock.finishTransaction).toHaveBeenCalledWith({ purchase: tx, isConsumable: false });
  });

  it.each([
    [manualReview("review-case")],
    [inactive()],
    [granted({ receiptTier: "TEAM" })],
  ])("fails a listener purchase closed when backend verification is not a matching live grant", async (verification) => {
    verifyIap.mockResolvedValue(verification);

    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchase(
      purchase("com.braavolabs.individual.monthly", "tx-purchase", 10),
    );

    await expect(pending).rejects.toThrow(/matching granted entitlement/i);
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("does not finish when backend verification throws", async () => {
    verifyIap.mockRejectedValue(new Error("verification unavailable"));
    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchase(
      purchase("com.braavolabs.individual.monthly", "tx-verify-failure", 10),
    );

    await expect(pending).rejects.toThrow(/verification unavailable/i);
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("ignores a wrong-SKU listener event before claiming the active request", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchase(
      purchase("com.braavolabs.team.monthly", "tx-wrong-sku", 10),
    );
    await Promise.resolve();
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();

    const matching = purchase("com.braavolabs.individual.monthly", "tx-after-wrong-sku", 20);
    iapMock.emitPurchase(matching);
    await expect(pending).resolves.toMatchObject({ receiptTier: "INDIVIDUAL" });
    expect(iapMock.finishTransaction).toHaveBeenCalledExactlyOnceWith({
      purchase: matching,
      isConsumable: false,
    });
  });

  it("ignores a wrong-platform listener event before claiming the active request", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchase(
      purchase("com.braavolabs.individual.monthly", "play-wrong-platform", 10, "android"),
    );
    await Promise.resolve();
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();

    iapMock.emitPurchase(purchase("com.braavolabs.individual.monthly", "tx-right-platform", 20));
    await expect(pending).resolves.toMatchObject({ receiptTier: "INDIVIDUAL" });
  });

  it("ignores mismatched productId/productIds error events and accepts a correlated error", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({
      code: "E_OTHER_PRODUCT",
      message: "unrelated",
      productId: "com.braavolabs.team.monthly",
    });
    iapMock.emitPurchaseError({
      code: "E_OTHER_PRODUCTS",
      message: "unrelated list",
      productIds: ["com.braavolabs.creator.monthly", "com.braavolabs.pro.monthly"],
    });
    await Promise.resolve();
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();

    iapMock.emitPurchaseError({
      code: "E_NETWORK_ERROR",
      message: "Store unavailable",
      productIds: ["com.braavolabs.individual.monthly"],
    });
    await expect(pending).rejects.toThrow(/store unavailable/i);
  });

  it("ignores an uncorrelated error event with no product identity", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({
      code: "E_NETWORK_ERROR",
      message: "Unowned store error",
    });
    await Promise.resolve();
    expect(verifyIap).not.toHaveBeenCalled();

    const matching = purchase(
      "com.braavolabs.individual.monthly",
      "tx-after-unowned-error",
      10,
    );
    iapMock.emitPurchase(matching);
    await expect(pending).resolves.toMatchObject({ receiptTier: "INDIVIDUAL" });
    expect(iapMock.finishTransaction).toHaveBeenCalledExactlyOnceWith({
      purchase: matching,
      isConsumable: false,
    });
  });

  it("ignores every error event after the matching success event is being processed", async () => {
    const finishGate = deferred<void>();
    iapMock.finishTransaction.mockReturnValueOnce(finishGate.promise);
    const { result: pending } = await dispatchIndividualPurchase();
    const matching = purchase(
      "com.braavolabs.individual.monthly",
      "tx-processing",
      10,
    );
    iapMock.emitPurchase(matching);
    await vi.waitFor(() => expect(iapMock.finishTransaction).toHaveBeenCalledOnce());

    iapMock.emitPurchaseError({
      code: "E_LATE_ERROR",
      message: "Late matching error",
      productId: "com.braavolabs.individual.monthly",
    });
    iapMock.emitPurchaseError({ code: "E_LATE_UNOWNED", message: "Late unowned error" });
    finishGate.resolve();

    await expect(pending).resolves.toMatchObject({ receiptTier: "INDIVIDUAL" });
    expect(iapMock.finishTransaction).toHaveBeenCalledExactlyOnceWith({
      purchase: matching,
      isConsumable: false,
    });
  });

  it.each(["user-cancelled", "E_USER_CANCELLED"])("normalizes native cancellation %s without relying on English", async code => {
    const { result } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({ code, productId: INDIVIDUAL_PACKAGE.productId, message: "İşlem iptal edildi" });
    await expect(result).rejects.toMatchObject({ code: "user-cancelled" });
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("preserves cancellation when dispatch rejects before the listener", async () => {
    iapMock.requestPurchase.mockRejectedValueOnce({ code: "user-cancelled", message: "Annulé" });
    await expect(purchasePackage("token", "ios", INDIVIDUAL_PACKAGE)).rejects.toMatchObject({ code: "user-cancelled" });
    expect(verifyIap).not.toHaveBeenCalled();
  });

  it("normalizes legacy uncoded checkout cancellation at the native boundary", async () => {
    const { result } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({ productId: INDIVIDUAL_PACKAGE.productId, message: "User cancelled" });
    await expect(result).rejects.toMatchObject({ code: "user-cancelled" });
  });

  it("never normalizes a coded network error as cancellation based on its message", async () => {
    const { result } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({ code: "network-error", productId: INDIVIDUAL_PACKAGE.productId, message: "Purchase canceled" });
    await expect(result).rejects.not.toMatchObject({ code: "user-cancelled" });
  });

  it("settles a canceled purchase from purchaseErrorListener without finishing", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({
      code: "E_USER_CANCELLED",
      message: "Purchase canceled",
      productId: "com.braavolabs.individual.monthly",
    });

    await expect(pending).rejects.toThrow(/cancel/i);
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("serializes purchase requests and releases the slot after an error event", async () => {
    const { result: first } = await dispatchIndividualPurchase();
    await expect(
      purchasePackage("token", "ios", INDIVIDUAL_PACKAGE),
    ).rejects.toThrow(/already in progress/i);
    expect(iapMock.requestPurchase).toHaveBeenCalledTimes(1);

    iapMock.emitPurchaseError({
      code: "E_NETWORK_ERROR",
      message: "Store unavailable",
      productId: "com.braavolabs.individual.monthly",
    });
    await expect(first).rejects.toThrow(/store unavailable/i);

    const { result: second } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({
      code: "E_USER_CANCELLED",
      message: "Purchase canceled",
      productId: "com.braavolabs.individual.monthly",
    });
    await expect(second).rejects.toThrow(/cancel/i);
    expect(iapMock.requestPurchase).toHaveBeenCalledTimes(2);
  });

  it("blocks restore while a purchase owns the shared operation and releases after error", async () => {
    iapMock.getAvailablePurchases.mockResolvedValue([]);
    getIapEntitlement.mockResolvedValue({ effectiveTier: null });
    const { result: pending } = await dispatchIndividualPurchase();
    // The purchase itself looks at earlier purchases once.
    iapMock.getAvailablePurchases.mockClear();

    const blocked = await restorePurchases("token", "ios").then(
      () => null,
      (error: unknown) => error,
    );
    iapMock.emitPurchaseError({
      code: "E_USER_CANCELLED",
      message: "Purchase canceled",
      productId: "com.braavolabs.individual.monthly",
    });
    await expect(pending).rejects.toThrow(/cancel/i);

    const afterRelease = await restorePurchases("token", "ios");
    expect(blocked).toBeInstanceOf(Error);
    expect((blocked as Error).message).toMatch(/operation.*in progress/i);
    expect(iapMock.getAvailablePurchases).toHaveBeenCalledTimes(1);
    expect(afterRelease).toMatchObject({ retryRequired: false, attentionRequired: false });
  });

  it("blocks purchase while restore owns the shared operation and releases afterward", async () => {
    const storeGate = deferred<Purchase[]>();
    iapMock.getAvailablePurchases.mockReturnValueOnce(storeGate.promise);
    getIapEntitlement.mockResolvedValue({ effectiveTier: null });
    const restore = restorePurchases("token", "ios");
    await vi.waitFor(() => expect(iapMock.getAvailablePurchases).toHaveBeenCalledOnce());

    const purchaseOutcome = purchasePackage("token", "ios", INDIVIDUAL_PACKAGE).then(
      () => null,
      (error: unknown) => error,
    );
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
    iapMock.emitPurchaseError({
      code: "E_USER_CANCELLED",
      message: "Purchase canceled",
      productId: "com.braavolabs.individual.monthly",
    });
    const blocked = await purchaseOutcome;
    storeGate.resolve([]);
    await restore;

    expect(blocked).toBeInstanceOf(Error);
    expect((blocked as Error).message).toMatch(/operation.*in progress/i);
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();

    const { result: afterRelease } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({
      code: "E_USER_CANCELLED",
      message: "Purchase canceled",
      productId: "com.braavolabs.individual.monthly",
    });
    await expect(afterRelease).rejects.toThrow(/cancel/i);
  });

  it("releases the shared operation after purchase dispatch failure", async () => {
    iapMock.requestPurchase.mockRejectedValueOnce(new Error("dispatch failed"));
    await expect(
      purchasePackage("token", "ios", INDIVIDUAL_PACKAGE),
    ).rejects.toThrow(/dispatch failed/i);

    iapMock.getAvailablePurchases.mockResolvedValue([]);
    getIapEntitlement.mockResolvedValue({ effectiveTier: null });
    await expect(restorePurchases("token", "ios")).resolves.toMatchObject({
      retryRequired: false,
      attentionRequired: false,
    });
  });

  it("verifies and finishes a duplicate success event exactly once", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    const tx = purchase("com.braavolabs.individual.monthly", "tx-duplicate", 10);
    iapMock.emitPurchase(tx);
    iapMock.emitPurchase(tx);

    await expect(pending).resolves.toMatchObject({ receiptTier: "INDIVIDUAL" });
    expect(verifyIap).toHaveBeenCalledTimes(1);
    expect(iapMock.finishTransaction).toHaveBeenCalledTimes(1);
  });

  it("keeps receipt tier separate when an existing Team entitlement remains effective", async () => {
    verifyIap.mockResolvedValue(granted({ effectiveTier: "TEAM" }));
    const { result: pending } = await dispatchIndividualPurchase();
    const tx = purchase("com.braavolabs.individual.monthly", "tx-team-effective", 10);
    iapMock.emitPurchase(tx);

    await expect(pending).resolves.toEqual({
      receiptTier: "INDIVIDUAL",
      effectiveTier: "TEAM",
      expiresAt: ACTIVE_FUTURE,
    });
    expect(iapMock.finishTransaction).toHaveBeenCalledExactlyOnceWith({ purchase: tx, isConsumable: false });
  });

  it("leaves a no-owner background transaction unfinished for authenticated restore", async () => {
    await ensureIapReady("ios");
    iapMock.emitPurchase(
      purchase("com.braavolabs.individual.monthly", "tx-background", 10),
    );
    await Promise.resolve();

    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });
});

describe("additive legacy restore", () => {
  it("maps stable historical identities and fails ambiguous/unknown SKUs closed", () => {
    expect(LEGACY_SUBSCRIPTION_SKU_MAP["com.braavolabs.creator.yearly"]).toBe("INDIVIDUAL");
    expect(legacyRestorePlanForProduct("com.braavolabs.pro.monthly")).toBe("TEAM");
    expect(legacyRestorePlanForProduct("com.braavolabs.business.monthly")).toBe("MANUAL_REVIEW");
    expect(legacyRestorePlanForProduct("unknown.sku")).toBeNull();
  });

  it("preserves the silent-only historical Team yearly lookup and rejects malformed keys", async () => {
    expect(legacyRestorePlanForProduct("com.braavolabs.team.yearly")).toBeNull();
    expect(() => tierFromProduct("com.braavolabs.team.yearly")).toThrow();
    for (const id of ["constructor", "__proto__", "toString", ["com.braavolabs.creator.monthly"]]) {
      expect(legacyRestorePlanForProduct(id as string)).toBeNull();
    }
    const tx = purchase("com.braavolabs.creator.monthly", "tx", 10);
    iapMock.getAvailablePurchases.mockResolvedValueOnce([{ ...tx, productId: undefined }, { ...tx, productId: [] }]);
    getIapEntitlement.mockResolvedValueOnce({ effectiveTier: null });
    await expect(restorePurchases("token", "ios")).resolves.toMatchObject({ retryRequired: true });
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it.each(["enumeration", "verification"])("stops a detached restore after %s", async phase => {
    let current = true;
    const check = () => { if (!current) throw new Error("account changed"); };
    iapMock.getAvailablePurchases.mockImplementationOnce(async () => {
      if (phase === "enumeration") current = false;
      return ["a", "b"].map(id => purchase("com.braavolabs.creator.monthly", id, 10));
    });
    if (phase === "verification") verifyIap.mockImplementationOnce(async () => {
      current = false;
      return granted({ receiptTier: "INDIVIDUAL", effectiveTier: "INDIVIDUAL" });
    });
    await expect(restorePurchases("old", "ios", check)).rejects.toThrow("account changed");
    expect(verifyIap).toHaveBeenCalledTimes(phase === "enumeration" ? 0 : 1);
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
    expect(getIapEntitlement).not.toHaveBeenCalled();
  });

  it("drops a projection that arrives after an account change", async () => {
    let current = true;
    iapMock.getAvailablePurchases.mockResolvedValueOnce([]);
    getIapEntitlement.mockImplementationOnce(async () => {
      current = false;
      return { effectiveTier: "INDIVIDUAL" };
    });
    await expect(restorePurchases("old", "ios", () => {
      if (!current) throw new Error("account changed");
    })).rejects.toThrow("account changed");
  });

  it("sorts receipt replay deterministically independent of store order", () => {
    const input = [
      purchase("com.braavolabs.pro.monthly", "tx-b", 20),
      purchase("com.braavolabs.creator.monthly", "tx-a", 10),
      purchase("com.braavolabs.business.monthly", "tx-c", 20),
    ];
    const expected = ["tx-a", "tx-b", "tx-c"];
    expect(sortPurchasesForRestore(input).map((item) => item.transactionId)).toEqual(expected);
    expect(sortPurchasesForRestore([...input].reverse()).map((item) => item.transactionId)).toEqual(expected);
  });

  it("replays every unique receipt once in stable order; duplicate delivery is idempotent", async () => {
    iapMock.getAvailablePurchases.mockResolvedValue([
      purchase("com.braavolabs.business.monthly", "tx-c", 30),
      purchase("com.braavolabs.creator.monthly", "tx-a", 10),
      purchase("com.braavolabs.pro.monthly", "tx-b", 20),
      purchase("com.braavolabs.pro.monthly", "tx-b", 20),
      purchase("unknown.sku", "tx-error", 25),
    ]);

    verifyIap.mockImplementation(async (_token: string, body: { productId: string }) => {
      if (body.productId === "unknown.sku") throw new Error("provider unavailable");
      const receiptTier = legacyRestorePlanForProduct(body.productId);
      if (receiptTier === "MANUAL_REVIEW") {
        return manualReview("review-business", {
          effectiveTier: "TEAM",
        });
      }
      if (receiptTier !== "INDIVIDUAL" && receiptTier !== "TEAM") {
        throw new Error("unexpected unmapped restore fixture");
      }
      return granted({ receiptTier, effectiveTier: "TEAM" });
    });
    getIapEntitlement.mockResolvedValue({ effectiveTier: "TEAM" });

    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: "TEAM",
      manualReviewCases: ["review-business"],
      finishPending: false,
      retryRequired: true,
      attentionRequired: false,
    });
    expect(verifyIap.mock.calls.map(([, body]) => body)).toEqual([
      { provider: "apple", receipt: "tx-a", productId: "com.braavolabs.creator.monthly" },
      { provider: "apple", receipt: "tx-b", productId: "com.braavolabs.pro.monthly" },
      { provider: "apple", receipt: "tx-error", productId: "unknown.sku" },
      { provider: "apple", receipt: "tx-c", productId: "com.braavolabs.business.monthly" },
    ]);
    expect(iapMock.finishTransaction).toHaveBeenCalledTimes(2);
    expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("token");
    expect(verifyIap.mock.invocationCallOrder.at(-1)).toBeLessThan(
      getIapEntitlement.mock.invocationCallOrder[0]!,
    );
  });
});

describe("fail-closed restore outcome", () => {
  function arrange(
    purchases: Purchase[],
    responses: Record<string, VerifyFixture | Error>,
    effectiveTier: "INDIVIDUAL" | "TEAM" | null = null,
  ) {
    iapMock.getAvailablePurchases.mockResolvedValue(purchases);
    verifyIap.mockImplementation(async (_token: string, body: { productId: string }) => {
      const response = responses[body.productId];
      if (!response) throw new Error(`missing fixture for ${body.productId}`);
      if (response instanceof Error) throw response;
      return response;
    });
    getIapEntitlement.mockResolvedValue({ effectiveTier });
  }

  it("serializes parallel restores so one receipt is verified and finished once", async () => {
    const productId = "com.braavolabs.individual.monthly";
    const tx = purchase(productId, "tx-parallel-restore", 10);
    const verificationGate = deferred<GrantedFixture>();
    iapMock.getAvailablePurchases.mockResolvedValue([tx]);
    verifyIap.mockReturnValue(verificationGate.promise);
    getIapEntitlement.mockResolvedValue({ effectiveTier: "INDIVIDUAL" });

    const first = restorePurchases("token", "ios");
    await vi.waitFor(() => expect(verifyIap).toHaveBeenCalledOnce());
    const second = restorePurchases("token", "ios").then(
      () => null,
      (error: unknown) => error,
    );
    verificationGate.resolve(granted());

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult).toMatchObject({ effectiveTier: "INDIVIDUAL" });
    expect(secondResult).toBeInstanceOf(Error);
    expect((secondResult as Error).message).toMatch(/operation.*in progress/i);
    expect(verifyIap).toHaveBeenCalledTimes(1);
    expect(iapMock.finishTransaction).toHaveBeenCalledExactlyOnceWith({
      purchase: tx,
      isConsumable: false,
    });

    iapMock.getAvailablePurchases.mockResolvedValueOnce([]);
    await expect(restorePurchases("token", "ios")).resolves.toMatchObject({
      retryRequired: false,
      attentionRequired: false,
    });
  });

  it.each([
    ["com.braavolabs.business.monthly", "review-business"],
    ["com.braavolabs.enterprise.monthly", "review-enterprise"],
  ])("maps HTTP-successful ambiguous receipt %s to manual review, never active", async (productId, reviewCaseId) => {
    arrange(
      [purchase(productId, `tx-${reviewCaseId}`, 10)],
      {
        [productId]: manualReview(reviewCaseId),
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: null,
      manualReviewCases: [reviewCaseId],
      finishPending: false,
      retryRequired: false,
      attentionRequired: false,
    });
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ["pending", "com.braavolabs.individual.monthly"],
    ["rejected", "com.braavolabs.team.monthly"],
    ["expired", "com.braavolabs.individual.monthly"],
    ["inactive", "com.braavolabs.team.monthly"],
    ["conflict", "com.braavolabs.individual.monthly"],
    ["acknowledgement_error", "com.braavolabs.individual.monthly"],
  ])("fails closed for non-granting canonical outcome %s / %s", async (caseName, productId) => {
    arrange(
      [purchase(productId, `tx-${caseName}`, 10)],
      {
        [productId]: caseName === "rejected" || caseName === "conflict"
          ? manualReview(`review-${caseName}`)
          : inactive(),
      },
    );

    const result = await restorePurchases("token", "ios");
    expect(result.effectiveTier).toBeNull();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("fails closed for the invented in_grace near-miss status", async () => {
    const productId = "com.braavolabs.team.monthly";
    arrange(
      [purchase(productId, "tx-in-grace-near-miss", 10)],
      {
        [productId]: {
          outcome: "granted",
          receiptTier: "TEAM",
          effectiveTier: "TEAM",
          providerStatus: "in_grace",
          expiresAt: ACTIVE_FUTURE,
        } as unknown as VerifyFixture,
      },
    );

    await restorePurchases("token", "ios");
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ["expired", { outcome: "granted", receiptTier: "TEAM", effectiveTier: "TEAM", providerStatus: "active", expiresAt: EXPIRED_PAST }],
    ["revoked", { outcome: "granted", receiptTier: "TEAM", effectiveTier: "TEAM", providerStatus: "revoked", expiresAt: ACTIVE_FUTURE }],
    ["cancelled", { outcome: "granted", receiptTier: "TEAM", effectiveTier: "TEAM", providerStatus: "cancelled", expiresAt: ACTIVE_FUTURE }],
    ["invalid expiry", { outcome: "granted", receiptTier: "TEAM", effectiveTier: "TEAM", providerStatus: "active", expiresAt: "not-a-date" }],
    ["missing expiry", { outcome: "granted", receiptTier: "TEAM", effectiveTier: "TEAM", providerStatus: "active" }],
    ["null receipt tier", { outcome: "granted", receiptTier: null, effectiveTier: "TEAM", providerStatus: "active", expiresAt: ACTIVE_FUTURE }],
    ["review id on grant", { outcome: "granted", receiptTier: "TEAM", effectiveTier: "TEAM", providerStatus: "active", expiresAt: ACTIVE_FUTURE, reviewCaseId: "review-forbidden" }],
  ])("never finishes malformed granted restore response: %s", async (_caseName, response) => {
    const productId = "com.braavolabs.team.monthly";
    arrange(
      [purchase(productId, `tx-malformed-${_caseName}`, 10)],
      { [productId]: response as unknown as VerifyFixture },
    );

    await expect(restorePurchases("token", "ios")).resolves.toMatchObject({
      retryRequired: true,
    });
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
    expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("token");
  });

  it.each([
    ["inactive status", { ...manualReview("review-safe"), providerStatus: "inactive" }],
    ["expired", { ...manualReview("review-safe"), expiresAt: EXPIRED_PAST }],
    ["non-null receipt tier", { ...manualReview("review-safe"), receiptTier: "TEAM" }],
    ["unsafe id", { ...manualReview("../receipt/raw"), reviewCaseId: "../receipt/raw" }],
    ["oversized id", manualReview("r".repeat(129))],
  ])("rejects malformed manual-review response: %s", async (_caseName, response) => {
    const productId = "com.braavolabs.business.monthly";
    arrange([purchase(productId, `tx-manual-${_caseName}`, 10)], {
      [productId]: response as unknown as VerifyFixture,
    });
    const result = await restorePurchases("token", "ios");
    expect(result).toMatchObject({ manualReviewCases: [], retryRequired: true });
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("rejects an inactive response that carries active status or a review id", async () => {
    const productId = "com.braavolabs.individual.monthly";
    arrange([purchase(productId, "tx-invalid-inactive", 10)], {
      [productId]: {
        ...inactive(),
        providerStatus: "active",
        reviewCaseId: "review-forbidden",
      } as unknown as VerifyFixture,
    });
    await expect(restorePurchases("token", "ios")).resolves.toMatchObject({ retryRequired: true });
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("fails closed when verification reports success:false despite canonical-looking fields", async () => {
    const productId = "com.braavolabs.individual.monthly";
    arrange(
      [purchase(productId, "tx-not-granted", 10)],
      {
        [productId]: {
          success: false,
          planTier: "INDIVIDUAL",
          status: "active",
          expiresAt: ACTIVE_FUTURE,
        } as unknown as VerifyFixture,
      },
    );

    await restorePurchases("token", "ios");
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ["com.braavolabs.individual.monthly", "INDIVIDUAL", "active"],
    ["com.braavolabs.team.monthly", "TEAM", "in_grace_period"],
  ] as const)("returns active only for a live canonical grant: %s / %s", async (productId, receiptTier, providerStatus) => {
    const tx = purchase(productId, `tx-${providerStatus}`, 10);
    arrange(
      [tx],
      {
        [productId]: granted({ receiptTier, effectiveTier: receiptTier, providerStatus }),
      },
      receiptTier,
    );

    await expect(restorePurchases("token", "ios")).resolves.toMatchObject({ effectiveTier: receiptTier });
    expect(iapMock.finishTransaction).toHaveBeenCalledExactlyOnceWith({ purchase: tx, isConsumable: false });
  });

  it("lets a surviving canonical active grant win a mixed replay", async () => {
    const business = "com.braavolabs.business.monthly";
    const individual = "com.braavolabs.individual.monthly";
    const team = "com.braavolabs.team.monthly";
    arrange(
      [
        purchase(business, "tx-manual", 10),
        purchase(individual, "tx-revoked", 20),
        purchase(team, "tx-active", 30),
      ],
      {
        [business]: manualReview("review-business"),
        [individual]: inactive(),
        [team]: granted({ receiptTier: "TEAM", effectiveTier: "TEAM", providerStatus: "in_grace_period" }),
      },
      "TEAM",
    );

    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: "TEAM",
      manualReviewCases: ["review-business"],
      finishPending: false,
      retryRequired: false,
      attentionRequired: false,
    });
    expect(verifyIap).toHaveBeenCalledTimes(3);
    expect(iapMock.finishTransaction).toHaveBeenCalledTimes(1);
    expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("token");
  });

  it("lets manual review beat none when no canonical active grant survives", async () => {
    const business = "com.braavolabs.business.monthly";
    const individual = "com.braavolabs.individual.monthly";
    arrange(
      [purchase(business, "tx-manual", 10), purchase(individual, "tx-expired", 20)],
      {
        [business]: manualReview("review-business"),
        [individual]: inactive(),
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: null,
      manualReviewCases: ["review-business"],
      finishPending: false,
      retryRequired: false,
      attentionRequired: false,
    });
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("keeps a granted receipt durable when store acknowledgement must be retried", async () => {
    const team = "com.braavolabs.team.monthly";
    const tx = purchase(team, "tx-finish-pending", 10);
    arrange([tx], { [team]: granted({ receiptTier: "TEAM", effectiveTier: "TEAM" }) }, "TEAM");
    iapMock.finishTransaction.mockRejectedValueOnce(new Error("finish failed"));

    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: "TEAM",
      manualReviewCases: [],
      finishPending: true,
      retryRequired: false,
      attentionRequired: false,
    });
    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: "TEAM",
      manualReviewCases: [],
      finishPending: false,
      retryRequired: false,
      attentionRequired: false,
    });
    expect(verifyIap).toHaveBeenCalledTimes(2);
    expect(iapMock.finishTransaction).toHaveBeenCalledTimes(2);
    expect(iapMock.finishTransaction).toHaveBeenNthCalledWith(1, { purchase: tx, isConsumable: false });
    expect(iapMock.finishTransaction).toHaveBeenNthCalledWith(2, { purchase: tx, isConsumable: false });
  });

  it("continues to the one shared projection after a provider error without finishing", async () => {
    const unknown = "unknown.sku";
    arrange([purchase(unknown, "tx-provider-error", 10)], {
      [unknown]: new Error("provider unavailable"),
    }, "TEAM");

    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: "TEAM",
      manualReviewCases: [],
      finishPending: false,
      retryRequired: true,
      attentionRequired: false,
    });
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
    expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("token");
  });

  it("reads the shared projection once even when the store returns no receipts", async () => {
    iapMock.getAvailablePurchases.mockResolvedValue([]);
    getIapEntitlement.mockResolvedValue({ effectiveTier: "TEAM" });
    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: "TEAM",
      manualReviewCases: [],
      finishPending: false,
      retryRequired: false,
      attentionRequired: false,
    });
    expect(verifyIap).not.toHaveBeenCalled();
    expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("token");
  });

  it.each(["receipt", "error"])("releases stalled iOS restore and ignores a late %s", async late => {
    const started = deferred<void>();
    const gate = deferred<Purchase[]>();
    iapMock.getAvailablePurchases.mockImplementationOnce(() => {
      started.resolve();
      return gate.promise;
    });
    getIapEntitlement.mockResolvedValue({ effectiveTier: null });
    vi.useFakeTimers();
    const pending = restorePurchases("first", "ios");
    try {
      await started.promise;
      expect(iapMock.getAvailablePurchases).toHaveBeenCalledExactlyOnceWith({ alsoPublishToEventListenerIOS: false });
      await vi.advanceTimersByTimeAsync(29_999);
      expect(getIapEntitlement).not.toHaveBeenCalled();
      await expect(restorePurchases("second", "ios")).rejects.toThrow(/in progress/);
      await vi.advanceTimersByTimeAsync(1);
      expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("first");
      const result = await pending;
      expect(restoreFeedbackKeys(result)).toEqual(["plans.restoredRetryRequired"]);
      iapMock.getAvailablePurchases.mockResolvedValueOnce([]);
      await expect(restorePurchases("second", "ios")).resolves.toMatchObject({ retryRequired: false });
      if (late === "receipt") gate.resolve([purchase(INDIVIDUAL_PACKAGE.productId, "late", 1)]);
      else gate.reject(new Error("late native failure"));
      await vi.advanceTimersByTimeAsync(0);
      expect(verifyIap).not.toHaveBeenCalled();
      expect(iapMock.finishTransaction).not.toHaveBeenCalled();
      expect(getIapEntitlement).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      gate.resolve([]);
      vi.useRealTimers();
      await pending;
    }
  });

  it("keeps the restore lock through verification after the read deadline", async () => {
    const started = deferred<void>();
    const verified = deferred<IapVerifyResponse>();
    iapMock.getAvailablePurchases.mockResolvedValueOnce([purchase(INDIVIDUAL_PACKAGE.productId, "on-time", 1)]);
    verifyIap.mockImplementationOnce(() => {
      started.resolve();
      return verified.promise;
    });
    vi.useFakeTimers();
    const pending = restorePurchases("first", "ios");
    try {
      await started.promise;
      await vi.advanceTimersByTimeAsync(30_001);
      expect(vi.getTimerCount()).toBe(0);
      await expect(restorePurchases("second", "ios")).rejects.toThrow(/in progress/);
      expect(iapMock.finishTransaction).not.toHaveBeenCalled();
      verified.resolve(granted());
      await expect(pending).resolves.toMatchObject({ retryRequired: false });
      expect(iapMock.finishTransaction).toHaveBeenCalledOnce();
    } finally {
      verified.resolve(granted());
      vi.useRealTimers();
      await pending;
    }
  });

  it("sets retryRequired on store enumeration failure and still projects exactly once", async () => {
    iapMock.getAvailablePurchases.mockRejectedValueOnce(new Error("store unavailable"));
    getIapEntitlement.mockResolvedValue({ effectiveTier: "TEAM" });
    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: "TEAM",
      manualReviewCases: [],
      finishPending: false,
      retryRequired: true,
      attentionRequired: false,
    });
    expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("token");

    iapMock.getAvailablePurchases.mockResolvedValueOnce([]);
    await expect(restorePurchases("token", "ios")).resolves.toMatchObject({
      retryRequired: false,
      attentionRequired: false,
    });
  });

  it("sets retryRequired when the shared entitlement projection fails", async () => {
    iapMock.getAvailablePurchases.mockResolvedValue([]);
    getIapEntitlement.mockRejectedValue(new Error("projection unavailable"));
    await expect(restorePurchases("token", "ios")).resolves.toEqual({
      effectiveTier: null,
      manualReviewCases: [],
      finishPending: false,
      retryRequired: true,
      attentionRequired: false,
    });
    expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("token");
  });

  it("does not request retry for a permanent ApiError 400 unknown receipt", async () => {
    const productId = "unknown.sku";
    const permanent = Object.assign(new Error("unknown product"), {
      name: "ApiError",
      status: 400,
    });
    arrange([purchase(productId, "tx-unknown", 10)], { [productId]: permanent });
    const result = await restorePurchases("token", "ios");
    expect(result).toMatchObject({
      retryRequired: false,
      attentionRequired: true,
    });
    expect(restoreFeedbackKeys(result)).toEqual(["plans.restoredAttentionRequired"]);
    expect(restoreFeedbackKeys(result)).not.toContain("plans.restoredNone");
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("returns restoredNone only for an empty store with no projected entitlement", async () => {
    iapMock.getAvailablePurchases.mockResolvedValue([]);
    getIapEntitlement.mockResolvedValue({ effectiveTier: null });
    const result = await restorePurchases("token", "ios");
    expect(result).toEqual({
      effectiveTier: null,
      manualReviewCases: [],
      finishPending: false,
      retryRequired: false,
      attentionRequired: false,
    });
    expect(restoreFeedbackKeys(result)).toEqual(["plans.restoredNone"]);
  });

  it("requests retry for a transient ApiError 503 receipt failure", async () => {
    const productId = "unknown.sku";
    const transient = Object.assign(new Error("provider unavailable"), {
      name: "ApiError",
      status: 503,
    });
    arrange([purchase(productId, "tx-transient", 10)], { [productId]: transient });
    await expect(restorePurchases("token", "ios")).resolves.toMatchObject({
      retryRequired: true,
    });
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("keeps a receipt retryable after a status 0 timeout or network failure", async () => {
    const productId = "com.braavolabs.individual.monthly";
    const offline = Object.assign(new Error("network unavailable"), { name: "ApiError", status: 0 });
    arrange([purchase(productId, "tx-network", 10)], { [productId]: offline });
    const result = await restorePurchases("token", "ios");
    expect(result).toMatchObject({ retryRequired: true, attentionRequired: false, finishPending: false });
    expect(restoreFeedbackKeys(result)).toEqual(["plans.restoredRetryRequired"]);
    expect(verifyIap).toHaveBeenCalledExactlyOnceWith("token", {
      provider: "apple", receipt: "tx-network", productId,
    });
    expect(getIapEntitlement).toHaveBeenCalledExactlyOnceWith("token");
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("never logs raw receipts, tokens, or provider error text", async () => {
    const sentinel = "RAW-RECEIPT-TOKEN-DO-NOT-LOG";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    iapMock.getAvailablePurchases.mockResolvedValue([
      purchase("unknown.sku", sentinel, 10),
    ]);
    verifyIap.mockRejectedValue(new Error(`provider echoed ${sentinel}`));
    getIapEntitlement.mockRejectedValue(new Error(`projection echoed ${sentinel}`));

    await restorePurchases(sentinel, "ios");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(sentinel);
    expect(warn.mock.calls.every((args) => args.length === 1 && typeof args[0] === "string")).toBe(true);
    expect(iapSource).not.toMatch(/console\.warn\([^\n]*,\s*(?:e|error)\s*\)/);
    warn.mockRestore();
  });

  it("binds each typed restore outcome to a distinct user message", () => {
    expect(restoreFeedbackKeys({
      effectiveTier: "TEAM",
      manualReviewCases: ["review-opaque-1", "review-opaque-2"],
      finishPending: true,
      retryRequired: true,
      attentionRequired: true,
    })).toEqual([
      "plans.restoredOk",
      "plans.restoredManualReview",
      "plans.restoredFinishPending",
      "plans.restoredRetryRequired",
      "plans.restoredAttentionRequired",
    ]);
    expect(restoreFeedbackKeys({
      effectiveTier: null,
      manualReviewCases: [],
      finishPending: false,
      retryRequired: false,
      attentionRequired: false,
    })).toEqual(["plans.restoredNone"]);
    expect(plansScreen).toContain("result.effectiveTier");
    expect(plansScreen).toContain("result.manualReviewCases.length");
    expect(plansScreen).toContain("result.finishPending");
    expect(plansScreen).toContain("result.retryRequired");
    expect(plansScreen).toContain("result.attentionRequired");
    expect(plansScreen).toContain('"plans.restoredOk"');
    expect(plansScreen).toContain('"plans.restoredManualReview"');
    expect(plansScreen).toContain('"plans.restoredFinishPending"');
    expect(plansScreen).toContain('"plans.restoredRetryRequired"');
    expect(plansScreen).toContain('"plans.restoredAttentionRequired"');
    expect(plansScreen).toContain('"plans.restoredNone"');
    expect(plansScreen).toContain('messages.join("\\n")');
  });

  it("mutually disables purchase and restore controls while either operation is active", () => {
    expect(plansScreen).toContain("disabled={disabled}");
    expect(plansScreen).toContain("disabled={restoring || loadingId !== null}");
    expect(plansScreen).toContain(
      'const restoreDisabled = restoring || loadingId !== null || status !== "READY";',
    );
    expect(plansScreen).toContain("disabled={restoreDisabled}");
    expect(plansScreen).toContain("accessibilityState={{ busy: restoring, disabled: restoreDisabled }}");
  });
});

describe("purchase listener reliability", () => {
  it("fails IAP readiness closed when the success listener cannot attach", async () => {
    const rawListenerError = "RAW-SUCCESS-LISTENER-ATTACH-ERROR";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.resetModules();
    iapMock.purchaseUpdatedListener.mockImplementationOnce(() => {
      throw new Error(rawListenerError);
    });
    const freshIap = await import("./iap");
    const status = await freshIap.ensureIapReady("ios");
    const purchaseErrors: unknown[] = [];
    if (status === "UNAVAILABLE") {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        purchaseErrors.push(await freshIap.purchasePackage(
          "token",
          "ios",
          INDIVIDUAL_PACKAGE,
        ).then(
          () => null,
          (error: unknown) => error,
        ));
      }
    }
    const warningCalls = [...warn.mock.calls];
    warn.mockRestore();

    expect(status).toBe("UNAVAILABLE");
    expect(freshIap.canRetryIapConnection()).toBe(false);
    expect(iapMock.purchaseErrorListener).not.toHaveBeenCalled();
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();
    expect(purchaseErrors).toHaveLength(2);
    expect(purchaseErrors.every(
      (error) => error instanceof Error && /unavailable/i.test(error.message),
    )).toBe(true);
    expect(JSON.stringify(warningCalls)).not.toContain(rawListenerError);
    expect(warningCalls).toEqual([["[iap] purchase_updated_listener_attach_failed"]]);
  });

  it("keeps success plus timeout safe when the error listener cannot attach", async () => {
    const rawListenerError = "RAW-ERROR-LISTENER-ATTACH-ERROR";
    const rawAuthToken = "RAW-AUTH-TOKEN-TIMEOUT";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.resetModules();
    iapMock.purchaseErrorListener.mockImplementationOnce(() => {
      throw new Error(rawListenerError);
    });
    const freshIap = await import("./iap");
    const status = await freshIap.ensureIapReady("ios");

    const first = freshIap.purchasePackage("token", "ios", INDIVIDUAL_PACKAGE);
    await vi.waitFor(() => expect(iapMock.requestPurchase).toHaveBeenCalledTimes(1));
    iapMock.emitPurchase(purchase(
      "com.braavolabs.individual.monthly",
      "tx-without-error-listener",
      10,
    ));
    const firstResult = await first;

    vi.useFakeTimers();
    let timeoutSettled = false;
    let timeoutError: unknown = null;
    const timedPurchase = freshIap.purchasePackage(
      rawAuthToken,
      "ios",
      INDIVIDUAL_PACKAGE,
    ).then(
      () => {
        timeoutSettled = true;
      },
      (error: unknown) => {
        timeoutSettled = true;
        timeoutError = error;
      },
    );
    await vi.waitFor(() => expect(iapMock.requestPurchase).toHaveBeenCalledTimes(2));
    await vi.runAllTimersAsync();
    const settledAfterTimers = timeoutSettled;

    if (!settledAfterTimers) {
      iapMock.emitPurchase(purchase(
        "com.braavolabs.individual.monthly",
        "tx-timeout-red-cleanup",
        20,
      ));
    }
    await timedPurchase;

    let afterTimeoutSettled = false;
    const afterTimeout = freshIap.purchasePackage(
      "token",
      "ios",
      INDIVIDUAL_PACKAGE,
    ).then(
      () => null,
      (error: unknown) => error,
    ).then((outcome) => {
      afterTimeoutSettled = true;
      return outcome;
    });
    for (let index = 0; index < 5 && !afterTimeoutSettled; index += 1) {
      await Promise.resolve();
    }
    if (!afterTimeoutSettled) {
      iapMock.emitPurchase(purchase(
        "com.braavolabs.individual.monthly",
        "tx-after-timeout-red-cleanup",
        30,
      ));
    }
    const afterTimeoutError = await afterTimeout;
    iapMock.getAvailablePurchases.mockResolvedValueOnce([]);
    getIapEntitlement.mockResolvedValueOnce({ effectiveTier: null });
    const restoreAfterTimeout = await freshIap.restorePurchases("token", "ios");
    const warningCalls = [...warn.mock.calls];
    vi.useRealTimers();
    warn.mockRestore();

    expect(status).toBe("READY");
    expect(firstResult.receiptTier).toBe("INDIVIDUAL");
    expect(settledAfterTimers).toBe(true);
    expect(timeoutError).toBeInstanceOf(Error);
    expect((timeoutError as Error).message).toMatch(/timed out/i);
    expect((timeoutError as Error).message).not.toContain(rawAuthToken);
    expect(afterTimeoutError).toBeInstanceOf(Error);
    expect((afterTimeoutError as Error).message).toMatch(/restore.*restart|restart.*restore/i);
    expect(iapMock.requestPurchase).toHaveBeenCalledTimes(2);
    expect(restoreAfterTimeout).toMatchObject({
      effectiveTier: null,
      retryRequired: false,
      attentionRequired: false,
    });
    expect(JSON.stringify(warningCalls)).not.toContain(rawListenerError);
    expect(JSON.stringify(warningCalls)).not.toContain(rawAuthToken);
    expect(warningCalls).toEqual([["[iap] purchase_error_listener_attach_failed"]]);
  });

  it("holds the lease through a timed-out dispatch and quarantines its late generation", async () => {
    vi.resetModules();
    const freshIap = await import("./iap");
    expect(await freshIap.ensureIapReady("ios")).toBe("READY");

    vi.useFakeTimers();
    const dispatchGate = deferred<unknown>();
    iapMock.requestPurchase.mockReturnValueOnce(dispatchGate.promise);
    const firstPurchase = freshIap.purchasePackage(
      "token",
      "ios",
      INDIVIDUAL_PACKAGE,
    ).then(
      () => null,
      (error: unknown) => error,
    );
    await vi.waitFor(() => expect(iapMock.requestPurchase).toHaveBeenCalledTimes(1));
    await vi.runAllTimersAsync();
    const timeoutError = await firstPurchase;

    let blockedPurchaseSettled = false;
    const blockedPurchase = freshIap.purchasePackage(
      "token",
      "ios",
      INDIVIDUAL_PACKAGE,
    ).then(
      () => null,
      (error: unknown) => error,
    ).then((outcome) => {
      blockedPurchaseSettled = true;
      return outcome;
    });
    for (let index = 0; index < 5 && !blockedPurchaseSettled; index += 1) {
      await Promise.resolve();
    }
    if (!blockedPurchaseSettled) {
      iapMock.emitPurchaseError({
        code: "E_RED_CLEANUP",
        message: "Cleanup",
        productId: "com.braavolabs.individual.monthly",
      });
    }
    const blockedPurchaseError = await blockedPurchase;

    const blockedRestoreError = await freshIap.restorePurchases("token", "ios").then(
      () => null,
      (error: unknown) => error,
    );
    vi.useRealTimers();

    dispatchGate.resolve([]);
    await Promise.resolve();
    await Promise.resolve();

    iapMock.getAvailablePurchases.mockResolvedValueOnce([]);
    getIapEntitlement.mockResolvedValueOnce({ effectiveTier: null });
    const restoreAfterDispatch = await freshIap.restorePurchases("token", "ios");

    let postSettlePurchaseSettled = false;
    const postSettlePurchase = freshIap.purchasePackage(
      "token",
      "ios",
      INDIVIDUAL_PACKAGE,
    ).then(
      (result) => result,
      (error: unknown) => error,
    ).then((outcome) => {
      postSettlePurchaseSettled = true;
      return outcome;
    });
    for (let index = 0; index < 5 && !postSettlePurchaseSettled; index += 1) {
      await Promise.resolve();
    }
    const verifyCallsBeforeLateEvent = verifyIap.mock.calls.length;
    iapMock.emitPurchase(
      purchase("com.braavolabs.individual.monthly", "tx-late-generation", 10),
    );
    const lateGenerationWasClaimed = verifyIap.mock.calls.length !== verifyCallsBeforeLateEvent;
    if (!postSettlePurchaseSettled && !lateGenerationWasClaimed) {
      iapMock.emitPurchaseError({
        code: "E_RED_CLEANUP",
        message: "Cleanup",
        productId: "com.braavolabs.individual.monthly",
      });
    }
    const postSettlePurchaseOutcome = await postSettlePurchase;

    expect(timeoutError).toBeInstanceOf(Error);
    expect((timeoutError as Error).message).toMatch(/timed out/i);
    expect(blockedPurchaseError).toBeInstanceOf(Error);
    expect((blockedPurchaseError as Error).message).toMatch(/already in progress|restore.*restart/i);
    expect(blockedRestoreError).toBeInstanceOf(Error);
    expect((blockedRestoreError as Error).message).toMatch(/already in progress/i);
    expect(restoreAfterDispatch).toMatchObject({
      effectiveTier: null,
      retryRequired: false,
      attentionRequired: false,
    });
    expect(postSettlePurchaseOutcome).toBeInstanceOf(Error);
    expect((postSettlePurchaseOutcome as Error).message).toMatch(
      /restore.*restart|restart.*restore/i,
    );
    expect(lateGenerationWasClaimed).toBe(false);
  });
});

describe("store connection recovery after launch", () => {
  it.each(["rejected", "false"])("shares a %s connection attempt and retries only on demand", async (failure) => {
    vi.resetModules();
    const freshIap = await import("./iap");
    const start = deferred<boolean>();
    iapMock.initConnection.mockReturnValueOnce(start.promise);
    const launch = freshIap.ensureIapReady("ios");
    const overlapping = freshIap.ensureIapReady("ios");
    await vi.waitFor(() => expect(iapMock.initConnection).toHaveBeenCalledOnce());
    if (failure === "rejected") start.reject(new Error("store unavailable"));
    else start.resolve(false);

    expect(await Promise.all([launch, overlapping])).toEqual(["UNAVAILABLE", "UNAVAILABLE"]);
    expect(freshIap.canRetryIapConnection()).toBe(true);
    expect(iapMock.initConnection).toHaveBeenCalledOnce();
    expect(iapMock.purchaseUpdatedListener).not.toHaveBeenCalled();
    expect(iapMock.purchaseErrorListener).not.toHaveBeenCalled();
    expect(iapMock.getAvailablePurchases).not.toHaveBeenCalled();
    expect(getIapEntitlement).not.toHaveBeenCalled();

    iapMock.getAvailablePurchases.mockResolvedValueOnce([]);
    const restore = freshIap.restorePurchases("token", "ios");
    expect(await freshIap.ensureIapReady("ios")).toBe("READY");
    expect(await restore).toMatchObject({ retryRequired: false });
    expect(freshIap.canRetryIapConnection()).toBe(false);
    expect(await freshIap.ensureIapReady("ios")).toBe("READY");
    expect(iapMock.initConnection).toHaveBeenCalledTimes(2);
    expect(iapMock.purchaseUpdatedListener).toHaveBeenCalledOnce();
    expect(iapMock.purchaseErrorListener).toHaveBeenCalledOnce();
    expect(iapMock.getAvailablePurchases).toHaveBeenCalledOnce();
    expect(iapMock.requestPurchase).not.toHaveBeenCalled();
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });
});
