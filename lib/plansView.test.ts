import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));

import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { plansEmptyState } from "./plansView";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const plansScreen = readFileSync(resolve(ROOT, "app/settings/plans.tsx"), "utf8");

// BRA-256: the web pricing page says "subscribe only from the iOS app, via the
// App Store". The Plans screen must never send the user back to the web (or to
// a dev-console explanation) when in-app purchase is not available.
describe("BRA-256 · Plans screen empty states (no web loop)", () => {
  it("keeps the iOS purchase path unchanged when IAP is ready with offerings", () => {
    expect(plansEmptyState({ platform: "ios", status: "READY", packageCount: 1 })).toEqual({ kind: "offerings" });
    expect(plansEmptyState({ platform: "android", status: "READY", packageCount: 1 })).toEqual({ kind: "offerings" });
    expect(plansEmptyState({ platform: "ios", status: "INITIALIZING", packageCount: 0 })).toEqual({ kind: "loading" });
    expect(plansEmptyState({ platform: "android", status: "INITIALIZING", packageCount: 0 })).toEqual({ kind: "loading" });
  });

  it("iOS with IAP unavailable: plain load-failure text plus the App Store subscriptions link", () => {
    expect(plansEmptyState({ platform: "ios", status: "UNAVAILABLE", packageCount: 0 })).toEqual({
      kind: "load-failed",
      titleKey: "plans.unavailableTitle",
      descKey: "plans.unavailableDesc",
      showStoreLink: true,
      showAutoRenewLegal: true,
    });
  });

  it("iOS ready but no product returned: plain load-failure text, no link, auto-renew legal kept", () => {
    expect(plansEmptyState({ platform: "ios", status: "READY", packageCount: 0 })).toEqual({
      kind: "no-offerings",
      titleKey: null,
      descKey: "plans.noOfferings",
      showStoreLink: false,
      showAutoRenewLegal: true,
    });
  });

  it("Android without offerings (unavailable or empty): says subscriptions start on iOS, no store link, no auto-renew legal", () => {
    for (const status of ["UNAVAILABLE", "READY"] as const) {
      expect(plansEmptyState({ platform: "android", status, packageCount: 0 })).toEqual({
        kind: "ios-only",
        titleKey: "plans.iosOnlyTitle",
        descKey: "plans.iosOnlyDesc",
        showStoreLink: false,
        showAutoRenewLegal: false,
      });
    }
  });

  it("never points at the web from the Plans screen's empty states", () => {
    expect(plansScreen).not.toMatch(/web dashboard|app\.braavolabs\.com|WEB_DASHBOARD/i);
    expect(plansScreen).toContain("plansEmptyState(");
    // Only terms + privacy (store-mandated legal links) may open braavolabs.com.
    const webOpens = plansScreen.match(/openExternalUrl\("https?:\/\/[^"]+"\)/g) ?? [];
    expect(webOpens.sort()).toEqual([
      'openExternalUrl("https://www.braavolabs.com/privacy")',
      'openExternalUrl("https://www.braavolabs.com/terms")',
    ]);
  });
});

describe("BRA-256 · copy parity across every supported locale", () => {
  const KEYS = ["plans.unavailableTitle", "plans.unavailableDesc", "plans.noOfferings", "plans.iosOnlyTitle", "plans.iosOnlyDesc"] as const;
  const BAD = /\{storeConsole\}|Expo Go|Play Console|App Store Connect|simulat|simülat|billing dashboard|faturalama panel|https?:\/\//i;

  it("covers the full locale registry", () => {
    expect(SUPPORTED_LOCALES.length).toBe(14);
  });

  it("every locale defines the new keys with its own text, with no dev-console or web wording", () => {
    setLocale("en", { persist: false });
    const english = Object.fromEntries(KEYS.map((key) => [key, t(key)]));
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      for (const key of KEYS) {
        const text = t(key);
        expect(text, `${locale} ${key}`).not.toBe(key);
        expect(text.trim().length, `${locale} ${key}`).toBeGreaterThan(3);
        expect(text, `${locale} ${key}`).not.toMatch(BAD);
        expect(text, `${locale} ${key} placeholder`).not.toMatch(/\{\w+\}/);
        if (locale !== "en") expect(text, `${locale} ${key} must be translated`).not.toBe(english[key]);
      }
    }
  });

  it("raw dictionary text: load-failure copy uses the {store} placeholder, never a hard-coded store name", () => {
    const sources = [
      readFileSync(resolve(ROOT, "lib/i18n.ts"), "utf8"),
      ...["pt-BR", "ja", "it", "id", "ko", "pl", "hi", "zh-Hans"].map((l) => readFileSync(resolve(ROOT, `lib/locales/${l}.ts`), "utf8")),
    ];
    let seen = 0;
    for (const source of sources) {
      for (const key of ["plans.unavailableTitle", "plans.unavailableDesc", "plans.noOfferings"]) {
        for (const match of source.matchAll(new RegExp(`^  "${key.replace(".", "\\.")}": (.*),$`, "gm"))) {
          seen += 1;
          expect(match[1], key).not.toMatch(/Google Play|Play Store|App Store/);
          if (key !== "plans.unavailableTitle") expect(match[1], key).toContain("{store}");
        }
      }
    }
    expect(seen).toBe(14 * 3);
  });

  it("the iOS-only notice names the App Store in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      expect(t("plans.iosOnlyDesc"), locale).toContain("App Store");
      expect(t("plans.iosOnlyDesc"), locale).toContain("iOS");
    }
  });
});
