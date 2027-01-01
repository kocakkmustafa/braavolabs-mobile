import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { askedAbout, controlLine, controlTitle } from "./controlWords";
import { errorMessage, setLocale, SUPPORTED_LOCALES, t } from "./i18n";

// The server sends the same English words for every site question and an English sentence with a full queue.
// The phone says both in its own language.
afterEach(() => setLocale("en", { persist: false }));

const site = { type: "SITE_PERMISSION", description: "Site permission" };
const full = { status: 503, code: "RELAY_QUEUE_FULL", message: "Server sentence." };

describe("in every language of the app", () => {
  it("a site question has its own title, on the card and in the dialog before a decision", () => {
    const seen = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const title = controlTitle(site, t)!;
      expect(title).toBe(t("approvals.siteTitle"));
      expect(title).not.toBe("approvals.siteTitle");
      // It names no target: the line is the title alone.
      expect(controlLine(site, t)).toBe(title);
      expect(askedAbout(site, "fallback", t)).toBe(title);
      seen.add(title);
    }
    // A missing translation would fall back to English and repeat its words.
    expect(seen.size).toBe(14);
  });

  it("a full queue has its own sentence", () => {
    const seen = new Set<string>();
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      const said = errorMessage(full, "fallback");
      expect(said).toBe(t("companion.queueFull"));
      expect(said).not.toBe("companion.queueFull");
      expect(said).not.toContain(full.message);
      seen.add(said);
    }
    expect(seen.size).toBe(14);
  });

  it("other approvals and other errors read as before", () => {
    expect(controlTitle({ type: "SPEND", description: "Buy" }, t)).toBeNull();
    expect(controlLine({ type: "SPEND", description: "Buy" }, t)).toBeNull();
    expect(askedAbout({ type: "SPEND", description: "Buy" }, "fallback", t)).toBe("Buy");
    expect(errorMessage({ status: 503 })).toBe(t("common.serverError"));
    expect(errorMessage({ status: 503, code: "OTHER" })).toBe(t("common.serverError"));
  });
});
