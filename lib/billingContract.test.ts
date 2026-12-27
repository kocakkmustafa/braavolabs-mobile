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
const APPLE_SUBSCRIPTIONS_URL = "https://apps.apple.com/account/subscriptions";
const PLAY_SUBSCRIPTIONS_URL = "https://play.google.com/store/account/subscriptions";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("billing recovery URL boundary", () => {
  it.each([
    "bad PRIVATE",
    "http://example.invalid/PRIVATE",
    "https://user:PRIVATE@www.braavolabs.com",
    "https://example.invalid/PRIVATE",
    "https://apps.apple.com/account/subscriptions?token=PRIVATE",
  ])("keeps external link diagnostics free of address data for %s", async url => {
    if (url.startsWith(APPLE_SUBSCRIPTIONS_URL)) {
      browser.openBrowserAsync.mockRejectedValueOnce(new Error("Unable to open " + url));
    }
    expect(await openExternalUrl(url)).toBe(false);
    expect(captureException).toHaveBeenCalledOnce();
    const [error, context] = captureException.mock.calls[0];
    expect(context.source).toMatch(/^openExternalUrl\./);
    expect(String(error) + JSON.stringify(context)).not.toContain("PRIVATE");
  });

  it.each(["opened", "cancel", "dismiss", "locked"])("reports the browser outcome for %s", async type => {
    browser.openBrowserAsync.mockResolvedValueOnce({ type });
    expect(await openExternalUrl(APPLE_SUBSCRIPTIONS_URL)).toBe(type !== "locked");
  });

  it.each([APPLE_SUBSCRIPTIONS_URL, PLAY_SUBSCRIPTIONS_URL])(
    "opens official subscription destination %s",
    async (url) => {
      await openExternalUrl(url);
      expect(browser.openBrowserAsync).toHaveBeenCalledExactlyOnceWith(url);
      expect(captureException).not.toHaveBeenCalled();
    },
  );

  it("uses one platform URL authority for every Plans action", () => {
    const plansSource = source("app/settings/plans.tsx");
    expect(plansSource.match(/STORE_SUBSCRIPTIONS_URL/g)).toHaveLength(4);
    expect(plansSource.split("openExternalUrl(STORE_SUBSCRIPTIONS_URL)")).toHaveLength(4);
    expect(plansSource.split(APPLE_SUBSCRIPTIONS_URL)).toHaveLength(2);
    expect(plansSource.split(PLAY_SUBSCRIPTIONS_URL)).toHaveLength(2);
    expect(plansSource).toContain('Platform.OS === "ios"');
    expect(plansSource).not.toContain("https://app.braavolabs.com/settings?tab=billing");

    const unavailableAction = plansSource.slice(
      plansSource.indexOf('t(view.titleKey)'),
      plansSource.indexOf("{/* ── No offerings", plansSource.indexOf('t(view.titleKey)')),
    );
    expect(unavailableAction).toContain("openExternalUrl(STORE_SUBSCRIPTIONS_URL)");
    expect(unavailableAction).toContain('variant="ghost"');
    expect(unavailableAction).toContain('icon="open_in_new"');

    const footerAction = plansSource.slice(
      plansSource.lastIndexOf("<Pressable"),
      plansSource.indexOf("</Pressable>", plansSource.lastIndexOf("<Pressable")),
    );
    expect(footerAction).toContain("openExternalUrl(STORE_SUBSCRIPTIONS_URL)");
    expect(footerAction).toContain('accessibilityRole="link"');
    expect(footerAction).toContain("opacity: pressed ? 0.6 : 1");
  });

  it.each([
    "http://app.braavolabs.com/settings?tab=billing",
    "https://user@app.braavolabs.com/settings?tab=billing",
    "https://app.braavolabs.com:444/settings?tab=billing",
    "https://billing.app.braavolabs.com/",
    "https://app.braavolabs.com.attacker.test/",
    "http://apps.apple.com/account/subscriptions",
    "https://user@apps.apple.com/account/subscriptions",
    "https://apps.apple.com:444/account/subscriptions",
    "https://apps.apple.com.attacker.test/account/subscriptions",
    "http://play.google.com/store/account/subscriptions",
    "https://user@play.google.com/store/account/subscriptions",
    "https://play.google.com:444/store/account/subscriptions",
    "https://play.google.com.attacker.test/store/account/subscriptions",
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

  it("recognizes Individual and Team as paid states, including restored Team", () => {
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
    expect(purchase).toMatchObject({
      outcome: "granted",
      receiptTier: "INDIVIDUAL",
      effectiveTier: "INDIVIDUAL",
      providerStatus: "active",
    });
  });
});
