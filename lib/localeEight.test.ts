import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined) } }));
import storage from "@react-native-async-storage/async-storage";
import { I18nManager } from "react-native";
import { SUPPORTED_LOCALES, getLocale, resolveLocale, setLocale, initI18n, t, formatDate } from "./i18n";
import { currency, percent, compactNumber } from "./format";

afterEach(() => { vi.unstubAllGlobals(); setLocale("en", { persist: false }); });

describe("canonical fourteen-locale mobile lifecycle", () => {
  it("uses the approved list, legacy es migration and regional inference", () => {
    expect(SUPPORTED_LOCALES).toEqual(["tr", "en", "es-419", "pt-BR", "de", "fr", "ja", "ar", "it", "ko", "id", "pl", "hi", "zh-Hans"]);
    expect(resolveLocale("es_MX")).toBe("es-419"); expect(resolveLocale("es")).toBe("es-419");
    expect(resolveLocale("pt-BR")).toBe("pt-BR"); expect(resolveLocale("ja-JP")).toBe("ja");
    expect(resolveLocale("not-a-locale")).toBeNull();
    setLocale("es", { persist: false }); expect(getLocale()).toBe("es-419");
  });

  it("a later explicit choice wins delayed storage and RTL is reversible", async () => {
    let resolve!: (value: string) => void;
    vi.mocked(storage.getItem).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const init = initI18n(); setLocale("ja", { persist: false }); resolve("ar"); await init;
    expect(getLocale()).toBe("ja");
    setLocale("ar", { persist: false }); expect(I18nManager.forceRTL).toHaveBeenLastCalledWith(true);
    setLocale("pt-BR", { persist: false }); expect(I18nManager.forceRTL).toHaveBeenLastCalledWith(false);
  });

  it("keeps amounts in USD while changing regional number and date presentation", () => {
    setLocale("pt-BR", { persist: false });
    expect(currency(1234.5)).toBe(new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" }).format(1234.5));
    expect(percent(0.25)).toContain("25");
    setLocale("ja", { persist: false });
    expect(formatDate("2026-10-20T12:00:00Z")).toBe(new Date("2026-10-20T12:00:00Z").toLocaleDateString("ja"));
  });

  it("retains readable values if an engine lacks Intl.NumberFormat", () => {
    vi.stubGlobal("Intl", {});
    expect(currency(3.5)).toBe("USD\u00a03.50");
    expect(percent(0.25)).toBe("25%"); expect(compactNumber(1200)).toBe("1200");
  });

  it.each(SUPPORTED_LOCALES)("%s resolves actual Companion states and placeholders", locale => {
    setLocale(locale, { persist: false });
    for (const key of ["companion.status.active", "companion.commandUnknown", "companion.historyLimited"]) expect(t(key)).not.toBe(key);
    expect(t("companion.summary", { total: 2, running: 1 })).not.toMatch(/\{(?:total|running)\}/);
  });
});
