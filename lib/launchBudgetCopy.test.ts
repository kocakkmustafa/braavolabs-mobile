import { describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { SUPPORTED_LOCALES } from "./i18n";
import { LAUNCH_COPY_FOR_TESTS, launchCopy } from "./launchBudgetCopy";

describe("launch copy, all shipped locales", () => {
  const keys = Object.keys(LAUNCH_COPY_FOR_TESTS.en);
  it("covers exactly the supported locales", () => {
    expect(Object.keys(LAUNCH_COPY_FOR_TESTS).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });
  it.each(SUPPORTED_LOCALES)("%s has every key, non-empty, translated", (loc) => {
    const c = LAUNCH_COPY_FOR_TESTS[loc] as Record<string, string>;
    expect(Object.keys(c).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      expect(c[k].trim()).not.toBe("");
      if (loc !== "en") expect(c[k], `${loc}.${k}`).not.toBe((LAUNCH_COPY_FOR_TESTS.en as Record<string, string>)[k]);
    }
  });
  it("falls back to English for an unknown locale", () => {
    expect(launchCopy("hostUnknown", "xx" as never)).toBe(LAUNCH_COPY_FOR_TESTS.en.hostUnknown);
  });
});
