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
}));
vi.mock("expo-iap", () => iapMock);

const verifyIap = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ api: { verifyIap } }));

import type { Purchase } from "expo-iap";
import {
  LEGACY_SUBSCRIPTION_SKU_MAP,
  NEW_SALE_SUBSCRIPTION_SKUS,
  legacyRestorePlanForProduct,
  listOfferings,
  purchasePackage,
  restorePurchases,
  sortPurchasesForRestore,
  tierFromProduct,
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

  it("renders the accepted price unit and no-inference/BYOK truth through i18n", () => {
    expect(plansScreen).toContain('t("plans.catalogTruth")');
    expect(plansScreen).toContain('t("plans.inferenceNotIncluded")');
    expect(plansScreen).toContain('t("plans.byokLocalCost")');
    expect(plansScreen).toContain('pkg.tier === "TEAM" ? t("plans.teamPeriod")');
    expect(plansScreen).not.toMatch(/Individual \$19|Inference is not included|active seat \/ month/);
    expect(plansScreen).not.toMatch(/tier === "(?:CREATOR|PRO|BUSINESS|ENTERPRISE)"/);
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
      plansScreen.match(/openExternalUrl\("https:\/\/[^"?]+\/settings\?tab=billing"\)/)?.[0] ?? "",
      settingsOpenWebRow,
    ];

    expect(authenticatedCallsites).toHaveLength(4);
    for (const callsite of authenticatedCallsites) {
      expect(callsite).toContain("https://app.braavolabs.com");
      expect(callsite).not.toMatch(/https:\/\/(?:www\.)?braavolabs\.com\/(?:login|billing)/);
    }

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

  it.each([
    [{ success: false, planTier: "INDIVIDUAL", status: "active", expiresAt: ACTIVE_FUTURE }],
    [{ success: true, planTier: "INDIVIDUAL", status: "revoked", expiresAt: ACTIVE_FUTURE }],
    [{ success: true, planTier: "INDIVIDUAL", status: "active", expiresAt: EXPIRED_PAST }],
    [{ success: true, planTier: "TEAM", status: "active", expiresAt: ACTIVE_FUTURE }],
  ])("fails a completed store purchase closed when backend verification is not a matching live grant", async (verification) => {
    iapMock.requestPurchase.mockResolvedValue(
      purchase("com.braavolabs.individual.monthly", "tx-purchase", 10),
    );
    verifyIap.mockResolvedValue(verification);

    await expect(
      purchasePackage("token", "ios", {
        identifier: "individual-monthly",
        productId: "com.braavolabs.individual.monthly",
        priceLabel: "$19.00",
        period: "monthly",
        tier: "INDIVIDUAL",
      }),
    ).rejects.toThrow(/verified active entitlement/i);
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
