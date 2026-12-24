import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined) } }));
import { currency, smallCurrency } from "./format";
import { SUPPORTED_LOCALES, setLocale } from "./i18n";

// Look of 2026-12-24: a long receipts line broke between "USD" and the number. A no-break space keeps them together.
// The receipts card itself is covered in receiptCoverage.test.ts, the cost card in mobileControlFlow.test.ts.

afterEach(() => { vi.restoreAllMocks(); setLocale("en", { persist: false }); });

describe("an amount never breaks between currency and number", () => {
  it("when the device cannot format a currency", () => {
    vi.spyOn(Intl, "NumberFormat").mockImplementation(function () { throw new RangeError("no data"); } as never);
    expect(currency(12.5)).toBe("USD\u00a012.50");
    expect(smallCurrency(0.0042)).toMatch(/^USD\u00a00\.0042/);
  });

  it.each(SUPPORTED_LOCALES)("%s", locale => {
    setLocale(locale, { persist: false });
    expect(currency(1234.5)).not.toMatch(/USD | USD|\$ | \$/);
  });
});
