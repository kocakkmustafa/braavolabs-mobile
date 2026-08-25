import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const browser = vi.hoisted(() => ({
  openBrowserAsync: vi.fn().mockResolvedValue(undefined),
}));
const captureException = vi.hoisted(() => vi.fn());

vi.mock("expo-web-browser", () => browser);
vi.mock("./observability", () => ({ captureException }));
vi.mock("./i18n", () => ({ t: (key: string) => key }));

import { openExternalUrl } from "./safeOpenUrl";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = (path: string) => readFileSync(resolve(ROOT, path), "utf8");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("billing recovery URL boundary", () => {
  it("opens the exact authenticated billing origin and path", async () => {
    const url = "https://app.braavolabs.com/settings?tab=billing";
    await openExternalUrl(url);
    expect(browser.openBrowserAsync).toHaveBeenCalledExactlyOnceWith(url);
    expect(captureException).not.toHaveBeenCalled();
  });

  it.each([
    "http://app.braavolabs.com/settings?tab=billing",
    "https://user@app.braavolabs.com/settings?tab=billing",
    "https://app.braavolabs.com:444/settings?tab=billing",
    "https://billing.app.braavolabs.com/",
    "https://app.braavolabs.com.attacker.test/",
    "javascript:alert(1)",
  ])("rejects non-canonical billing target %s", async (url) => {
    await openExternalUrl(url);
    expect(browser.openBrowserAsync).not.toHaveBeenCalled();
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("rejects userinfo and custom ports even on an existing public allowlisted host", async () => {
    await openExternalUrl("https://user@www.braavolabs.com/terms");
    await openExternalUrl("https://www.braavolabs.com:444/terms");
    expect(browser.openBrowserAsync).not.toHaveBeenCalled();
    expect(captureException).toHaveBeenCalledTimes(2);
  });
});

describe("canonical paid-state consumers", () => {
  let apiModule: typeof import("./api");

  beforeAll(async () => {
    process.env.EXPO_PUBLIC_MOCK = "1";
    apiModule = await import("./api");
  });

  afterAll(() => {
    delete process.env.EXPO_PUBLIC_MOCK;
  });

  it("recognizes only Individual and Team as active new-sale plans", () => {
    expect(apiModule.isCanonicalPaidPlan("INDIVIDUAL")).toBe(true);
    expect(apiModule.isCanonicalPaidPlan("TEAM")).toBe(true);
    for (const value of [undefined, null, "", "FREE", "CREATOR", "PRO", "BUSINESS", "ENTERPRISE", "UNKNOWN"]) {
      expect(apiModule.isCanonicalPaidPlan(value)).toBe(false);
    }
  });

  it.each(["app/(tabs)/index.tsx", "app/(tabs)/companies.tsx"])(
    "%s delegates active-plan truth to the shared canonical guard",
    (path) => {
      const contents = source(path);
      expect(contents).toContain("isCanonicalPaidPlan(me.tenant.plan)");
      expect(contents).not.toContain("const PAID_PLANS");
      expect(contents).not.toMatch(/new Set\(\[\s*"CREATOR"[\s\S]*?"ENTERPRISE"\s*\]\)/);
      expect(contents).toContain('https://app.braavolabs.com');
    },
  );

  it("does not render Free/trial guesses for an unknown settings plan", () => {
    const contents = source("app/settings/index.tsx");
    expect(contents).toContain("isCanonicalPaidPlan(me?.tenant?.plan)");
    expect(contents).toContain('t("settings.planUnavailable")');
    expect(contents).not.toMatch(/settings\.planFree|settings\.trialRunsLeft|me\?\.trial\?\.enabled|Free-trial/i);
  });

  it("keeps mock profile, billing and purchase responses on canonical plan states", async () => {
    const me = await apiModule.api.me("mock-token");
    const usage = await apiModule.api.billingUsage("mock-token");
    const subscription = await apiModule.api.billingSubscription("mock-token");
    const purchase = await apiModule.api.verifyIap("mock-token", {
      provider: "apple",
      receipt: "mock-receipt",
      productId: "com.braavolabs.individual.monthly",
    });

    expect(me.tenant.plan).toBe("INDIVIDUAL");
    expect(me.trial.enabled).toBe(false);
    expect(usage.plan).toBe("INDIVIDUAL");
    expect(subscription.plan).toBe("INDIVIDUAL");
    expect(purchase.planTier).toBe("INDIVIDUAL");
  });
});
