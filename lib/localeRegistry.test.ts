import { afterEach, expect, it, vi } from "vitest";
import { resolveLocale, SUPPORTED_LOCALES, LOCALE_OPTIONS } from "./localeRegistry";
afterEach(() => vi.unstubAllGlobals());
it("has exactly fourteen canonical choices and one RTL language", () => {
  expect(SUPPORTED_LOCALES).toEqual(["tr", "en", "es-419", "pt-BR", "de", "fr", "ja", "ar", "it", "ko", "id", "pl", "hi", "zh-Hans"]);
  expect(LOCALE_OPTIONS.map(x => x.code).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  expect(LOCALE_OPTIONS.filter(x => x.rtl).map(x => x.code)).toEqual(["ar"]);
});
it.each([["zh", "zh-Hans"], ["zh_CN", "zh-Hans"], ["zh-SG", "zh-Hans"], ["ZH-Hans-CN", "zh-Hans"], ["zh-Hans-TW", "zh-Hans"], ["zh-Hant", null], ["zh-TW", null], ["zh-HK-u-nu-latn", null], ["zh-Hant-CN", null], ["it_IT", "it"], ["ko-KR", "ko"], ["id-ID", "id"], ["in-ID", "id"], ["pl-PL", "pl"], ["hi-IN", "hi"], ["ar-SA-u-nu-latn", "ar"], ["pt-PT", "pt-BR"], ["es", "es-419"], ["en--US", null], ["pl-u", null], ["../en", null], ["xx", null], ["en-" + "a".repeat(65), null]])("%s maps to %s without claiming Traditional Chinese", (tag, locale) => {
  expect(resolveLocale(tag)).toBe(locale);
});
it("still resolves supported choices without optional Intl canonicalization", () => {
  vi.stubGlobal("Intl", {});
  expect(resolveLocale("hi_IN")).toBe("hi"); expect(resolveLocale("zh-TW")).toBeNull();
  expect(resolveLocale("pl-u")).toBeNull();
});
