import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("expo-localization", () => ({ getLocales: () => [{ languageTag: "en-US", languageCode: "en" }] }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}), removeItem: vi.fn(async () => {}) } }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
import { setLocale, t } from "./i18n";

const LOCALES = ["en", "tr", "es-419", "de", "fr", "ar", "pt-BR", "ja", "ko", "zh-Hans", "it", "id", "pl", "hi"] as const;
const COUNTED = [["modelLimits.runs", "n"], ["relayPanel.runs", "count"], ["settings.emergencyDone", "count"], ["settings.emergencyRemaining", "count"]] as const;
const CARD = ["Stop", "StopBody", "ConfirmTitle", "ConfirmBody", "None", "Done", "Partial", "Failed", "Remaining", "Truncated"].map((k) => `settings.emergency${k}`);
afterEach(() => setLocale("en", { persist: false }));

describe("counts say one thing or several things", () => {
  it.each(["en", "es-419", "de", "fr", "pt-BR", "it", "ar"] as const)("%s: one and five are worded differently", (locale) => {
    setLocale(locale, { persist: false });
    for (const [key, name] of COUNTED) {
      const digits = /[\d٠-٩]+/g;
      expect(t(key, { [name]: 1 }).replace(digits, "#"), key).not.toBe(t(key, { [name]: 5 }).replace(digits, "#"));
    }
  });
  it("Polish and English", () => {
    expect(t("relayPanel.runs", { count: 1 })).toBe("1 run this month");
    expect(t("settings.emergencyRemaining", { count: 1 })).toBe("1 run still working. Check it and try again.");
    expect(t("settings.emergencyDone", { count: 3 })).toBe("Stop requested for 3 runs.");
    setLocale("hi", { persist: false });
    expect(t("settings.emergencyRemaining", { count: 1 })).toContain("रहा है");
    expect(t("settings.emergencyRemaining", { count: 2 })).toContain("रहे हैं");
    setLocale("pl", { persist: false });
    expect([1, 3, 5].map((n) => t("modelLimits.runs", { n }))).toEqual(["1 uruchomienie w tym miesiącu", "3 uruchomienia w tym miesiącu", "5 uruchomień w tym miesiącu"]);
  });
  it.each(LOCALES)("%s: no placeholder and no bracketed plural is left for any count", (locale) => {
    setLocale(locale, { persist: false });
    expect(t("settings.emergencyPartial", { stopped: 1, failed: 1 })).not.toMatch(/[{}]|\((s|es)\)|konnten|detuvieron/);
    for (const [key, name] of COUNTED) for (const n of [0, 1, 2, 3, 11, 22, 100]) {
      expect(t(key, { [name]: n }), `${key} ${n}`).not.toMatch(/[{}]|\((s|es)\)|Lauf\/L/);
    }
  });
});

describe("the stop-everything card speaks the chosen language", () => {
  it.each(LOCALES.filter((l) => l !== "en"))("%s: no line is the English one, and the numbers stay in it", (locale) => {
    const english = CARD.map((key) => t(key));
    setLocale(locale, { persist: false });
    CARD.forEach((key, i) => {
      expect(t(key), key).not.toBe(english[i]);
      expect([...t(key).matchAll(/\{\w+\}/g)].map((m) => m[0]).sort(), key).toEqual([...english[i].matchAll(/\{\w+\}/g)].map((m) => m[0]).sort());
    });
  });
});
