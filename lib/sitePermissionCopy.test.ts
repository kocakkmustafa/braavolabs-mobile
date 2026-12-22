import { afterEach, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { sitePermissionCopy } from "./sitePermission";

afterEach(() => setLocale("en", { persist: false }));

it("names the site once in all 14 locales, translated outside English", () => {
  const seen = { once: new Set<string>(), task: new Set<string>() };
  expect(SUPPORTED_LOCALES).toHaveLength(14);
  for (const locale of SUPPORTED_LOCALES) {
    setLocale(locale, { persist: false });
    for (const duration of ["once", "task"] as const) {
      expect(t(duration === "once" ? "pair.siteOnce" : "pair.siteTask").split("{site}")).toHaveLength(2);
      const text = sitePermissionCopy({ origin: "https://example.org", duration });
      expect(text.split("\u2066https://example.org\u2069")).toHaveLength(2);
      expect(text).not.toContain("{");
      seen[duration].add(text);
    }
    expect(sitePermissionCopy({ origin: "https://example.org", duration: "task" })).toContain("24");
  }
  // A missing translation would fall back to English and repeat its sentence.
  expect([seen.once.size, seen.task.size]).toEqual([14, 14]);
});
