import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ getItem: vi.fn(), setItem: vi.fn(() => Promise.resolve()) }));
const rtl = vi.hoisted(() => ({ allowRTL: vi.fn(), forceRTL: vi.fn() }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: rtl }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: storage }));
import { getLocale, initI18n, resolveLocaleTag, setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** The dictionaries as plain objects, read from source so every locale is checked, not only the active one. */
function dictionaries(): Record<string, Record<string, string>> {
  const source = readFileSync(resolve(process.cwd(), "lib/i18n.ts"), "utf8");
  const names = [...source.matchAll(/\nconst ([A-Z_]+): Dict = \{\n([\s\S]*?)\n\};/g)];
  const out: Record<string, Record<string, string>> = {};
  for (const [, name, body] of names) {
    const dict: Record<string, string> = {};
    for (const line of body!.split("\n")) {
      const m = line.trim().match(/^("(?:[^"\\]|\\.)*")\s*:\s*("(?:[^"\\]|\\.)*"),?/);
      if (m) dict[JSON.parse(m[1]!)] = JSON.parse(m[2]!);
    }
    out[name!] = dict;
  }
  return out;
}
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

describe("the 14 company locales", () => {
  it("ships exactly the company's locale set", () => {
    expect(SUPPORTED_LOCALES).toEqual(["en", "tr", "es-419", "pt-BR", "de", "fr", "ja", "ar", "it", "ko", "id", "pl", "hi", "zh-Hans"]);
  });

  it("gives every locale every English key, with the same placeholders and line breaks", () => {
    const dicts = dictionaries();
    const en = dicts.EN!;
    expect(Object.keys(dicts).sort()).toEqual(["AR", "DE", "EN", "ES", "FR", "HI", "ID", "IT", "JA", "KO", "PL", "PT_BR", "TR", "ZH_HANS"]);
    for (const [name, dict] of Object.entries(dicts)) {
      expect(Object.keys(dict).sort(), name).toEqual(Object.keys(en).sort());
      for (const [key, value] of Object.entries(en)) {
        expect(placeholders(dict[key]!), `${name} ${key}`).toEqual(placeholders(value));
        expect(dict[key]!.split("\n").length, `${name} ${key} newlines`).toBe(value.split("\n").length);
        expect(dict[key]!.trim().length, `${name} ${key} empty`).toBeGreaterThan(0);
      }
    }
  });

  it("serves each locale's own strings through t()", () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      if (locale !== "en") expect(t("auth.signIn"), locale).not.toBe("Sign in");
      expect(t("relayPanel.lastOutcome", { outcome: "x" }), locale).toContain("x");
    }
    setLocale("en", { persist: false });
  });

  it("flips RTL only for Arabic", () => {
    for (const locale of SUPPORTED_LOCALES) {
      rtl.forceRTL.mockClear();
      setLocale(locale, { persist: false });
      expect(rtl.forceRTL, locale).toHaveBeenLastCalledWith(locale === "ar");
    }
    setLocale("en", { persist: false });
  });
});

describe("locale resolution", () => {
  beforeEach(() => { storage.getItem.mockReset(); storage.setItem.mockClear(); });

  it("maps OS tags with regions and scripts to the shipped variant", () => {
    expect(resolveLocaleTag("es-MX")).toBe("es-419");
    expect(resolveLocaleTag("es_ES")).toBe("es-419");
    expect(resolveLocaleTag("pt-PT")).toBe("pt-BR");
    expect(resolveLocaleTag("zh-Hant-TW")).toBe("zh-Hans");
    expect(resolveLocaleTag("ja-JP")).toBe("ja");
    expect(resolveLocaleTag("hi-IN")).toBe("hi");
    expect(resolveLocaleTag("TR")).toBe("tr");
    expect(resolveLocaleTag("nl-NL")).toBeNull();
    expect(resolveLocaleTag("")).toBeNull();
  });

  it("keeps a Spanish choice stored as the old \"es\" code", async () => {
    storage.getItem.mockResolvedValue("es");
    await initI18n();
    expect(getLocale()).toBe("es-419");
    expect(storage.setItem).toHaveBeenCalledWith("braavolabs:locale", "es-419");
    setLocale("en", { persist: false });
  });

  it("ignores an unknown stored value", async () => {
    storage.getItem.mockResolvedValue("xx");
    await initI18n();
    expect(SUPPORTED_LOCALES).toContain(getLocale());
    setLocale("en", { persist: false });
  });
});
