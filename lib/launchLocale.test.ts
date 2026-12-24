import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { t, setLocale, SUPPORTED_LOCALES } from "./i18n";

// MOB-06 b copy (launch budget field, observed host, spend stop) lives in lib/i18n.ts and lib/locales/*.
const KEYS = ["budgetLabel", "budgetHint", "budgetInvalid", "hostLabel", "hostComputer", "hostServer", "hostUnknown", "hostAsleep",
  "stopTitle", "stopBody", "stopNoAction", "raiseAction", "endAction"].map(k => `launch.${k}`);

afterEach(() => setLocale("en", { persist: false }));

describe("launch copy in the shipped locales", () => {
  it.each(SUPPORTED_LOCALES)("%s has every key, translated", (locale) => {
    setLocale("en", { persist: false });
    const en = KEYS.map(k => t(k));
    setLocale(locale, { persist: false });
    KEYS.forEach((k, i) => {
      const v = t(k);
      expect(v, `${locale} ${k}`).not.toBe(k);
      expect(v.trim()).not.toBe("");
      if (locale !== "en") expect(v, `${locale} ${k}`).not.toBe(en[i]);
    });
  });
  it("the three screens use t() with these keys, not a catalog of their own", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["components/LaunchBudgetField.tsx", "components/RunHostLine.tsx", "components/SpendStopNotice.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src).toContain('t("launch.');
      expect(src).not.toContain("launchCopy");
    }
  });
});
