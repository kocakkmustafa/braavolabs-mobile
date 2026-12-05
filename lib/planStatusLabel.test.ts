import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));

import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";

// BRA-264: "Plan status unavailable" was shown to every account without a
// canonical paid plan, which reads like an error. A loaded profile without a
// paid plan gets its own, honest line. No Free/trial guess (fail-closed).
describe("BRA-264 · settings plan status copy", () => {
  it("defines the 'no active plan' line in all 14 locales, translated, without guessing Free/trial", () => {
    setLocale("en", { persist: false });
    const english = t("settings.planNone");
    expect(english).not.toBe("settings.planNone");
    expect(SUPPORTED_LOCALES.length).toBe(14);
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const text = t("settings.planNone");
      expect(text, locale).not.toBe("settings.planNone");
      expect(text.trim().length, locale).toBeGreaterThan(3);
      expect(text, locale).not.toBe(t("settings.planUnavailable"));
      expect(text, locale).not.toMatch(/\b(?:annual|free|trial|creator|pro|business)\b|\{\w+\}|https?:\/\//i);
      if (locale !== "en") expect(text, locale).not.toBe(english);
    }
  });
});
