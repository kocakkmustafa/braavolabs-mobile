import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { t, setLocale, SUPPORTED_LOCALES, formatDate } from "./i18n";
import { cardinalCategory, pluralMessage } from "./localePlural";
import { currency, percent, compactNumber } from "./format";
import { timeAgo, timeUntil } from "./timeAgo";
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); setLocale("en", { persist: false }); });

describe("actual fourteen-locale lookup, cardinal and display contracts", () => {
  it.each(SUPPORTED_LOCALES)("%s preserves numbers, dates, missing values and important actions", locale => {
    setLocale(locale, { persist: false });
    for (const key of ["common.loading", "common.retry", "status.unknown", "companion.commandUnknown", "companion.commandRequested", "consent.body", "deleteAccount.bullet4", "settings.appearanceSaveFailed", "language.saveFailed"]) expect(t(key)).not.toBe(key);
    expect(t("deleteAccount.bullet4")).toContain("App Store");
    expect(t("companion.historyLimited")).toContain("500");
    expect(currency(null)).toBe("—"); expect(currency(0)).not.toBe("—");
    expect(currency(1234.5)).toBe(new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(1234.5));
    expect(percent(.25)).toBe(new Intl.NumberFormat(locale, { style: "percent", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(.25));
    expect(compactNumber(undefined)).toBe("—"); expect(formatDate("bad")).toBe("—");
    expect(formatDate("2026-10-20T12:00:00Z", { timeZone: "UTC" })).toBe(new Date("2026-10-20T12:00:00Z").toLocaleDateString(locale, { timeZone: "UTC" }));
  });
  it.each(SUPPORTED_LOCALES)("%s identifies the export part in status and action labels", locale => {
    setLocale(locale, { persist: false });
    expect(t("export.shared")).not.toBe("export.shared");
    expect(t("export.shared")).not.toBe(t("export.complete"));
    if (locale !== "en") expect(t("export.shared")).not.toBe("JSON file shared.");
    for (const key of ["export.progress", "export.cancel", "export.cancelled", "export.retry", "export.failed", "export.partDone"]) {
      setLocale("en", { persist: false });
      const fallback = t(key, { part: 23 });
      setLocale(locale, { persist: false });
      const label = t(key, { part: 23 });
      expect(label).toContain(new Intl.NumberFormat(locale).format(23));
      if (locale !== "en") expect(label).not.toBe(fallback);
    }
  });
  it.each(SUPPORTED_LOCALES)("%s has the BRA-539 expiry keys, translated (not the English text)", locale => {
    setLocale("en", { persist: false });
    const en = { warn: t("approvals.expiredProbably"), soon: t("approvals.expiresIn", { time: "X" }) };
    expect(en.warn).not.toBe("approvals.expiredProbably");
    setLocale(locale, { persist: false });
    expect(t("approvals.expiredProbably")).not.toBe("approvals.expiredProbably");
    expect(t("approvals.expiresIn", { time: "X" })).toContain("X");
    if (locale !== "en") {
      expect(t("approvals.expiredProbably")).not.toBe(en.warn);
      expect(t("approvals.expiresIn", { time: "X" })).not.toBe(en.soon);
    }
  });
  it.each(SUPPORTED_LOCALES)("%s says in its own words what is left out, signed elsewhere, guessed or changed", locale => {
    for (const key of ["approvals.details.cut", "approvals.details.target", "approvals.details.agentText", "approvals.signedOpen", "approvals.signedElsewhere",
      "approvals.clickOnly", "approvals.scrollMore", "approvals.artifactGuessed", "approvals.valuesHidden", "approvals.valuesUnnamed", "approvals.artifactCut", "approvals.artifactChanged", "drafts.tags", "drafts.changed"]) {
      setLocale("en", { persist: false });
      const en = t(key);
      setLocale(locale, { persist: false });
      expect(t(key)).not.toBe(key);
      if (locale !== "en") expect(t(key)).not.toBe(en);
    }
  });
  it.each([[0,"many"],[1,"one"],[2,"few"],[5,"many"],[12,"many"],[21,"many"],[22,"few"],[1.5,"other"]] as const)("Polish %s is %s in Intl and fallback", (n, category) => {
    expect(cardinalCategory("pl", n)).toBe(category);
    vi.stubGlobal("Intl", {}); expect(cardinalCategory("pl", n)).toBe(category);
  });
  it.each([[0,"zero"],[1,"one"],[2,"two"],[3,"few"],[11,"many"],[100,"other"],[1.5,"other"]] as const)("Arabic %s is %s in Intl and fallback", (n, category) => {
    expect(cardinalCategory("ar", n)).toBe(category);
    vi.stubGlobal("Intl", {}); expect(cardinalCategory("ar", n)).toBe(category);
  });
  it("routes actual step/agent/workspace/event messages through Polish and Arabic forms", () => {
    setLocale("pl", { persist: false });
    expect(t("workflows.stepCount", { n: 1 })).toBe("1 krok");
    expect(t("status.stepCount", { n: 2 })).toBe("2 kroki");
    expect(t("workflowDetail.stepCount", { n: 5 })).toBe("5 kroków");
    expect(t("companies.agentCount", { n: 22 })).toBe("22 agenci");
    expect(t("companies.count", { n: 1 })).toBe("1 obszar roboczy");
    setLocale("ar", { persist: false });
    expect(t("workflows.stepCount", { n: 0 })).toBe("لا خطوات");
    expect(t("status.stepCount", { n: 2 })).toBe("خطوتان");
    expect(t("companies.agentCount", { n: 1 })).toBe("وكيل واحد");
    expect(t("risks.eventCount", { n: 3 })).toBe(`${new Intl.NumberFormat("ar").format(3)} أحداث`);
    expect(pluralMessage("pl", "unknown", 1)).toBeNull();
    expect(pluralMessage("pl", "status.stepCount", NaN)).toBeNull();
  });
  it("keeps ordinal step labels separate from cardinal counts", () => {
    setLocale("en", { persist: false });
    expect(t("status.stepCount", { n: 1 })).toBe("1 step");
    expect(t("workflowDetail.stepFallback", { n: 2 })).toBe("Step 2");
    expect(t("status.stepCount", { n: 2 })).toBe("2 steps");
  });
  it("does not turn invalid or future timestamps into NaN years or a fake just-now", () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-20T12:00:00Z"));
    expect(timeAgo("invalid")).toBe("—");
    expect(timeUntil("invalid")).toBeNull();
    expect(timeAgo("2026-10-20T12:05:00Z")).toBe("in 5m");
  });
});
