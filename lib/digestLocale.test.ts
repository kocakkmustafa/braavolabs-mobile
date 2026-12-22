import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { t, setLocale, SUPPORTED_LOCALES } from "./i18n";
import { currency } from "./format";

const KEYS = [
  "title", "stateOff", "stateOnNoLimit", "stateOnLimit", "stateUnreadable", "saved", "toggle", "limitLabel", "limitInvalid", "hint",
  "save", "readOnly", "roleUnread", "err.tooFrequent", "err.ceiling", "err.managerLock", "err.forbidden", "err.notScheduled", "err.playbook",
  "err.busy", "err.notFound", "err.generic", "err.unsure", "err.unsureNoRead",
].map((k) => `digest.${k}`);

afterEach(() => setLocale("en", { persist: false }));

describe("SOH-09 d digest text in every locale", () => {
  it.each(SUPPORTED_LOCALES)("%s has every digest key, translated, with its tokens", (locale) => {
    setLocale("en", { persist: false });
    const en = KEYS.map((k) => t(k, { amount: "A", state: "S" }));
    setLocale(locale, { persist: false });
    for (const [i, key] of KEYS.entries()) {
      const text = t(key, { amount: "A", state: "S" });
      expect(text, key).not.toBe(key);
      if (locale !== "en") expect(text, key).not.toBe(en[i]);
    }
    expect(t("digest.stateOnLimit", { amount: "A" })).toContain("A");
    expect(t("digest.saved", { state: "S" })).toContain("S");
  });
  it.each(SUPPORTED_LOCALES)("%s shows the ceiling in the locale's money format", (locale) => {
    setLocale(locale, { persist: false });
    const amount = currency(1234.5);
    expect(amount).toBe(new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(1234.5));
    expect(t("digest.stateOnLimit", { amount })).toContain(amount);
  });
});
