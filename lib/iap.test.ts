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
let purchaseErrorCallback: ((error: { code?: string; message?: string }) => void) | null = null;

iapMock.purchaseUpdatedListener.mockImplementation((callback) => {
  purchaseUpdatedCallback = callback as (purchase: Purchase) => void;
  return { remove: vi.fn() };
});
iapMock.purchaseErrorListener.mockImplementation((callback) => {
  purchaseErrorCallback = callback as (error: { code?: string; message?: string }) => void;
  return { remove: vi.fn() };
});
iapMock.emitPurchase = (value: unknown) => {
  if (!purchaseUpdatedCallback) throw new Error("purchaseUpdatedListener is not attached");
  purchaseUpdatedCallback(value as Purchase);
};
iapMock.emitPurchaseError = (value: unknown) => {
  if (!purchaseErrorCallback) throw new Error("purchaseErrorListener is not attached");
  purchaseErrorCallback(value as { code?: string; message?: string });
};
vi.mock("expo-iap", () => iapMock);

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
vi.mock("./api", () => ({ api: { verifyIap } }));

import type { Purchase } from "expo-iap";
import { authoritativePriceSummary } from "../app/settings/plans";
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

const plansScreen = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../app/settings/plans.tsx"),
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

type VerifyFixture = {
  success: boolean;
  planTier: string;
  status: string;
  expiresAt?: string | null;
};

function purchase(
  productId: string,
  transactionId: string,
  transactionDate: number,
): Purchase {
  return { productId, transactionId, transactionDate, platform: "ios" } as unknown as Purchase;
}

const INDIVIDUAL_PACKAGE = {
  identifier: "individual-monthly",
  productId: "com.braavolabs.individual.monthly",
  priceLabel: "$19.00",
  period: "monthly",
  tier: "INDIVIDUAL",
} as const;

function offering(
  tier: OfferingPackage["tier"],
  priceLabel: string,
): OfferingPackage {
  return {
    identifier: `com.braavolabs.${tier.toLowerCase()}.monthly`,
    productId: `com.braavolabs.${tier.toLowerCase()}.monthly`,
    priceLabel,
    period: "monthly",
    tier,
  };
}

async function dispatchIndividualPurchase() {
  const dispatchCount = iapMock.requestPurchase.mock.calls.length;
  iapMock.requestPurchase.mockResolvedValue([]);
  const result = purchasePackage("token", "ios", INDIVIDUAL_PACKAGE);
  await vi.waitFor(() => expect(iapMock.requestPurchase).toHaveBeenCalledTimes(dispatchCount + 1));
  return { result };
}

beforeEach(() => {
  vi.clearAllMocks();
  verifyIap.mockResolvedValue({
    success: true,
    planTier: "INDIVIDUAL",
    status: "active",
    expiresAt: ACTIVE_FUTURE,
  });
});

describe("canonical mobile catalog", () => {
  it("offers exactly the same two monthly identities as platform", () => {
    expect(NEW_SALE_SUBSCRIPTION_SKUS).toEqual([
      "com.braavolabs.individual.monthly",
      "com.braavolabs.team.monthly",
    ]);
    expect(tierFromProduct(NEW_SALE_SUBSCRIPTION_SKUS[0])).toBe("INDIVIDUAL");
    expect(tierFromProduct(NEW_SALE_SUBSCRIPTION_SKUS[1])).toBe("TEAM");
    expect(() => tierFromProduct("com.braavolabs.creator.monthly")).toThrow(/unknown product/i);
  });

  it("renders only store-authoritative prices and keeps no-inference/BYOK truth through i18n", () => {
    expect(plansScreen).not.toContain('t("plans.catalogTruth")');
    expect(plansScreen).toContain("authoritativePriceSummary(packages)");
    expect(plansScreen).toContain("pkg.priceLabel");
    expect(plansScreen).toContain('t("plans.inferenceNotIncluded")');
    expect(plansScreen).toContain('t("plans.byokLocalCost")');
    expect(plansScreen).toContain('pkg.tier === "TEAM" ? t("plans.teamPeriod")');
    expect(plansScreen).not.toMatch(/\$(?:19|39)\b|Individual \$19|Inference is not included|active seat \/ month/);
    expect(plansScreen).not.toMatch(/tier === "(?:CREATOR|PRO|BUSINESS|ENTERPRISE)"/);
  });

  it("derives store prices verbatim in deterministic tier order", () => {
    expect(
      authoritativePriceSummary([
        offering("TEAM", "₺1.499,99"),
        offering("INDIVIDUAL", "₺749,99"),
      ]),
    ).toBe("INDIVIDUAL ₺749,99 · TEAM ₺1.499,99");
    expect(authoritativePriceSummary([offering("TEAM", "€39,99")])).toBe(
      "TEAM €39,99",
    );
  });

  it("fails closed for blank, duplicate, unknown, or absent offerings", () => {
    expect(authoritativePriceSummary([])).toBeNull();
    expect(authoritativePriceSummary([offering("TEAM", "   ")])).toBeNull();
    expect(
      authoritativePriceSummary([
        offering("TEAM", "€39,99"),
        offering("TEAM", "€39,99"),
      ]),
    ).toBeNull();
    expect(
      authoritativePriceSummary([
        offering("ENTERPRISE" as OfferingPackage["tier"], "$99"),
      ]),
    ).toBeNull();
  });

  it("keeps every authenticated web entry on app.braavolabs.com while support stays public", () => {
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
    expect(settingsSupportRow).toContain('subtitle="braavolabs.com"');
    expect(settingsSupportRow).toContain('openExternalUrl("https://braavolabs.com")');

    const publicAuthenticatedLiterals = sourceFilesUnder(APP_ROOT).flatMap((path) => {
      const contents = readFileSync(path, "utf8");
      return [...contents.matchAll(/https:\/\/(?:www\.)?braavolabs\.com\/(?:login|billing|settings\?tab=billing)(?=[/?#"'])/g)]
        .map((match) => `${path}:${match[0]}`);
    });
    expect(publicAuthenticatedLiterals).toEqual([]);
  });

  it("fetches only the new-sale snapshot and drops a store response outside it", async () => {
    iapMock.fetchProducts.mockResolvedValue([
      { id: NEW_SALE_SUBSCRIPTION_SKUS[0], displayPrice: "$19.00", platform: "ios" },
      { id: NEW_SALE_SUBSCRIPTION_SKUS[1], displayPrice: "$39.00", platform: "ios" },
      { id: "com.braavolabs.creator.monthly", displayPrice: "$19.00", platform: "ios" },
    ]);
    const offerings = await listOfferings("ios");
    expect(iapMock.fetchProducts).toHaveBeenCalledWith({ skus: [...NEW_SALE_SUBSCRIPTION_SKUS], type: "subs" });
    expect(offerings.map(({ productId, tier, period }) => ({ productId, tier, period }))).toEqual([
      { productId: NEW_SALE_SUBSCRIPTION_SKUS[0], tier: "INDIVIDUAL", period: "monthly" },
      { productId: NEW_SALE_SUBSCRIPTION_SKUS[1], tier: "TEAM", period: "monthly" },
    ]);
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
      planTier: "INDIVIDUAL",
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
    [{ success: false, planTier: "INDIVIDUAL", status: "active", expiresAt: ACTIVE_FUTURE }],
    [{ success: true, planTier: "INDIVIDUAL", status: "revoked", expiresAt: ACTIVE_FUTURE }],
    [{ success: true, planTier: "INDIVIDUAL", status: "active", expiresAt: EXPIRED_PAST }],
    [{ success: true, planTier: "TEAM", status: "active", expiresAt: ACTIVE_FUTURE }],
  ])("fails a listener purchase closed when backend verification is not a matching live grant", async (verification) => {
    verifyIap.mockResolvedValue(verification);

    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchase(
      purchase("com.braavolabs.individual.monthly", "tx-purchase", 10),
    );

    await expect(pending).rejects.toThrow(/verified active entitlement/i);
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

  it("rejects a wrong-SKU listener event without verifying or finishing it", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchase(
      purchase("com.braavolabs.team.monthly", "tx-wrong-sku", 10),
    );

    await expect(pending).rejects.toThrow(/does not match the active request/i);
    expect(verifyIap).not.toHaveBeenCalled();
    expect(iapMock.finishTransaction).not.toHaveBeenCalled();
  });

  it("settles a canceled purchase from purchaseErrorListener without finishing", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({ code: "E_USER_CANCELLED", message: "Purchase canceled" });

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

    iapMock.emitPurchaseError({ code: "E_NETWORK_ERROR", message: "Store unavailable" });
    await expect(first).rejects.toThrow(/store unavailable/i);

    const { result: second } = await dispatchIndividualPurchase();
    iapMock.emitPurchaseError({ code: "E_USER_CANCELLED", message: "Purchase canceled" });
    await expect(second).rejects.toThrow(/cancel/i);
    expect(iapMock.requestPurchase).toHaveBeenCalledTimes(2);
  });

  it("verifies and finishes a duplicate success event exactly once", async () => {
    const { result: pending } = await dispatchIndividualPurchase();
    const tx = purchase("com.braavolabs.individual.monthly", "tx-duplicate", 10);
    iapMock.emitPurchase(tx);
    iapMock.emitPurchase(tx);

    await expect(pending).resolves.toMatchObject({ planTier: "INDIVIDUAL" });
    expect(verifyIap).toHaveBeenCalledTimes(1);
    expect(iapMock.finishTransaction).toHaveBeenCalledTimes(1);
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
    expect(legacyRestorePlanForProduct("unknown.sku")).toBe("MANUAL_REVIEW");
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
    ]);

    verifyIap.mockImplementation(async (_token: string, body: { productId: string }) => {
      const planTier = legacyRestorePlanForProduct(body.productId);
      return {
        success: true,
        planTier,
        status: planTier === "MANUAL_REVIEW" ? "manual_review" : "active",
        expiresAt: planTier === "MANUAL_REVIEW" ? null : ACTIVE_FUTURE,
      } satisfies VerifyFixture;
    });

    await expect(restorePurchases("token", "ios")).resolves.toBe("ACTIVE_CANONICAL");
    expect(verifyIap.mock.calls.map(([, body]) => body)).toEqual([
      { provider: "apple", receipt: "tx-a", productId: "com.braavolabs.creator.monthly" },
      { provider: "apple", receipt: "tx-b", productId: "com.braavolabs.pro.monthly" },
      { provider: "apple", receipt: "tx-c", productId: "com.braavolabs.business.monthly" },
    ]);
  });
});

describe("fail-closed restore outcome", () => {
  function arrange(
    purchases: Purchase[],
    responses: Record<string, VerifyFixture>,
  ) {
    iapMock.getAvailablePurchases.mockResolvedValue(purchases);
    verifyIap.mockImplementation(async (_token: string, body: { productId: string }) => {
      const response = responses[body.productId];
      if (!response) throw new Error(`missing fixture for ${body.productId}`);
      return response;
    });
  }

  it.each([
    ["com.braavolabs.business.monthly", "BUSINESS", "active", ACTIVE_FUTURE],
    ["com.braavolabs.enterprise.monthly", "ENTERPRISE", "in_grace_period", ACTIVE_FUTURE],
    ["unknown.legacy.sku", "UNKNOWN", "manual_review", null],
  ])("maps HTTP-successful ambiguous receipt %s to manual review, never active", async (productId, planTier, status, expiresAt) => {
    arrange(
      [purchase(productId, `tx-${planTier.toLowerCase()}`, 10)],
      {
        [productId]: {
          success: true,
          planTier,
          status,
          expiresAt,
        },
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toBe("MANUAL_REVIEW");
  });

  it.each([
    ["com.braavolabs.individual.monthly", "INDIVIDUAL", "active", EXPIRED_PAST],
    ["com.braavolabs.team.monthly", "TEAM", "revoked", ACTIVE_FUTURE],
    ["com.braavolabs.individual.monthly", "INDIVIDUAL", "cancelled", ACTIVE_FUTURE],
    ["com.braavolabs.team.monthly", "TEAM", "active", "not-a-date"],
    ["com.braavolabs.individual.monthly", "INDIVIDUAL", "active", undefined],
  ])("fails closed for non-granting canonical outcome %s / %s", async (productId, planTier, status, expiresAt) => {
    arrange(
      [purchase(productId, `tx-${status}-${String(expiresAt)}`, 10)],
      {
        [productId]: { success: true, planTier, status, expiresAt },
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toBe("NONE");
  });

  it("fails closed for the invented in_grace near-miss status", async () => {
    const productId = "com.braavolabs.team.monthly";
    arrange(
      [purchase(productId, "tx-in-grace-near-miss", 10)],
      {
        [productId]: {
          success: true,
          planTier: "TEAM",
          status: "in_grace",
          expiresAt: ACTIVE_FUTURE,
        },
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toBe("NONE");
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
        },
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toBe("NONE");
  });

  it.each([
    ["com.braavolabs.individual.monthly", "INDIVIDUAL", "active"],
    ["com.braavolabs.team.monthly", "TEAM", "in_grace_period"],
  ])("returns active only for a live canonical grant: %s / %s", async (productId, planTier, status) => {
    arrange(
      [purchase(productId, `tx-${status}`, 10)],
      {
        [productId]: { success: true, planTier, status, expiresAt: ACTIVE_FUTURE },
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toBe("ACTIVE_CANONICAL");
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
        [business]: { success: true, planTier: "BUSINESS", status: "manual_review", expiresAt: null },
        [individual]: { success: true, planTier: "INDIVIDUAL", status: "revoked", expiresAt: ACTIVE_FUTURE },
        [team]: { success: true, planTier: "TEAM", status: "in_grace_period", expiresAt: ACTIVE_FUTURE },
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toBe("ACTIVE_CANONICAL");
  });

  it("lets manual review beat none when no canonical active grant survives", async () => {
    const unknown = "unknown.legacy.sku";
    const individual = "com.braavolabs.individual.monthly";
    arrange(
      [purchase(unknown, "tx-manual", 10), purchase(individual, "tx-expired", 20)],
      {
        [unknown]: { success: true, planTier: "UNKNOWN", status: "manual_review", expiresAt: null },
        [individual]: { success: true, planTier: "INDIVIDUAL", status: "active", expiresAt: EXPIRED_PAST },
      },
    );

    await expect(restorePurchases("token", "ios")).resolves.toBe("MANUAL_REVIEW");
  });

  it("binds each typed restore outcome to a distinct user message", () => {
    expect(plansScreen).toContain('result === "ACTIVE_CANONICAL"');
    expect(plansScreen).toContain('result === "MANUAL_REVIEW"');
    expect(plansScreen).toContain('t("plans.restoredOk")');
    expect(plansScreen).toContain('t("plans.restoredManualReview")');
    expect(plansScreen).toContain('t("plans.restoredNone")');
    expect(plansScreen).not.toMatch(/ok\s*\?\s*t\("plans\.restoredOk"\)/);
  });
});
