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

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sources = [
  "lib/i18n.ts",
  ...["pt-BR", "ja", "it", "id", "ko", "pl", "hi", "zh-Hans"].map((l) => `lib/locales/${l}.ts`),
].map((file) => readFileSync(resolve(ROOT, file), "utf8"));

// BRA-265: the app has no billing screen (subscriptions are handled by the
// store), so the More tab's Settings row must not promise "billing".
describe("BRA-265 · copy cleanup", () => {
  const BILLING = /billing|faturalama|facturación|abrechnung|facturation|الفوترة|請求|fatturazione|बिलिंग|penagihan|账单|rozliczenia|청구|cobrança/i;

  it("More → Settings subtitle names workspace and plan only, in all 14 locales", () => {
    expect(SUPPORTED_LOCALES.length).toBe(14);
    setLocale("en", { persist: false });
    expect(t("more.settingsSubtitle")).toBe("Workspace, plan");
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const text = t("more.settingsSubtitle");
      expect(text, locale).not.toBe("more.settingsSubtitle");
      expect(text, locale).not.toMatch(BILLING);
      expect(text.trim().length, locale).toBeGreaterThan(3);
    }
  });

  it("the unused plans.subtitle key is gone from every dictionary (its store and 'applies automatically' claims were never shown)", () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      expect(t("plans.subtitle"), locale).toBe("plans.subtitle");
    }
    for (const source of sources) expect(source).not.toMatch(/^ {2}"plans\.subtitle":/m);
  });
});
