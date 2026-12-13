import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
vi.mock("react-native", () => ({ I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { ApiError } from "./api";
import { EXTERNAL_DICTIONARIES } from "./testing/localeCatalogues";
import {
  badgeText, badgeView, combineStates, countsFromSettled, createSequence, detailFailure, detailView,
  failed, showStaleNotice, succeeded,
} from "./loadState";

const ok = (value: number): PromiseSettledResult<number> => ({ status: "fulfilled", value });
const bad = (reason: unknown): PromiseSettledResult<number> => ({ status: "rejected", reason });

describe("load state model", () => {
  it("a failed request is an error, never empty", () => {
    expect(failed(new Error("network"))).toEqual({ kind: "error", notFound: false });
    expect(failed(new ApiError(500, "boom"))).toEqual({ kind: "error", notFound: false });
  });
  it("404 is flagged as not found, other statuses are not", () => {
    expect(failed(new ApiError(404, "nope"))).toEqual({ kind: "error", notFound: true });
    expect(failed(new ApiError(503, "down"))).toMatchObject({ notFound: false });
  });
  it("an empty successful response is empty, not error", () => {
    expect(succeeded([])).toEqual({ kind: "empty" });
    expect(succeeded(0)).toEqual({ kind: "empty" });
    expect(succeeded([1])).toEqual({ kind: "ready", data: [1] });
  });
  it("a partial failure makes the combined state an error", () => {
    expect(combineStates([succeeded(3), failed(new Error("x"))]).kind).toBe("error");
    expect(combineStates([succeeded(0), succeeded(0)]).kind).toBe("empty");
    expect(combineStates([succeeded(0), succeeded(2)]).kind).toBe("ready");
    expect(combineStates([{ kind: "loading" }, succeeded(2)]).kind).toBe("loading");
  });
  it("badge shows a dash on error and never 0", () => {
    expect(badgeText(failed(new Error("x")))).toBe("—");
    expect(badgeText(succeeded(0))).toBeNull();
    expect(badgeText(succeeded(4))).toBe("4");
  });
});

describe("More tab counter decisions", () => {
  it("both requests failing yields error states, never a zero count, and a banner", () => {
    const v = countsFromSettled(bad(new Error("offline")), bad(new Error("offline")));
    expect(v.draft.kind).toBe("error");
    expect(v.risk.kind).toBe("error");
    expect(v.draft).not.toEqual(succeeded(0));
    expect(v.showBanner).toBe(true);
  });
  it("a partial draft failure is an error, not 0, and shows the banner", () => {
    const v = countsFromSettled(bad(new ApiError(500, "x")), ok(2));
    expect(v.draft.kind).toBe("error");
    expect(v.risk).toEqual({ kind: "ready", data: 2 });
    expect(v.showBanner).toBe(true);
  });
  it("a risk-only failure still shows the banner and keeps drafts", () => {
    const v = countsFromSettled(ok(3), bad(new Error("x")));
    expect(v.risk.kind).toBe("error");
    expect(v.draft).toEqual({ kind: "ready", data: 3 });
    expect(v.showBanner).toBe(true);
  });
  it("no active workspace (0 drafts) is empty, not an error, no banner", () => {
    const v = countsFromSettled(ok(0), ok(0));
    expect(v.draft).toEqual({ kind: "empty" });
    expect(v.risk).toEqual({ kind: "empty" });
    expect(v.showBanner).toBe(false);
  });
  it("error badge is visible as a dash with an accessible label key", () => {
    expect(badgeView(failed(new Error("x")))).toEqual({ text: "—", labelKey: "loadState.countUnavailable" });
  });
  it("count badge shows the number without an error label; empty/loading show nothing", () => {
    expect(badgeView(succeeded(4))).toEqual({ text: "4", labelKey: null });
    expect(badgeView(succeeded(0))).toBeNull();
    expect(badgeView({ kind: "loading" })).toBeNull();
  });
});

describe("workflow detail decisions", () => {
  it("404 means notFound and clears data; other failures mean failed and keep data", () => {
    expect(detailFailure(new ApiError(404, "x"))).toEqual({ failure: "notFound", clearPipeline: true });
    for (const err of [new ApiError(500, "x"), new ApiError(0, "x"), new Error("network"), undefined])
      expect(detailFailure(err)).toEqual({ failure: "failed", clearPipeline: false });
  });
  it("picks the right body", () => {
    expect(detailView(false, false, null)).toBe("loading");
    expect(detailView(true, false, "failed")).toBe("error");
    expect(detailView(true, false, "notFound")).toBe("notFound");
    expect(detailView(true, false, null)).toBe("notFound");
    expect(detailView(true, true, null)).toBe("content");
    expect(detailView(true, true, "failed")).toBe("content");
  });
  it("a failed refresh with data on screen shows a short notice; nothing else does", () => {
    expect(showStaleNotice(true, "failed")).toBe(true);
    expect(showStaleNotice(true, null)).toBe(false);
    expect(showStaleNotice(false, "failed")).toBe(false);
    expect(showStaleNotice(true, "notFound")).toBe(false);
  });
  it("only the latest request may write state", () => {
    const seq = createSequence();
    const first = seq.next();
    const second = seq.next();
    expect(seq.isLatest(first)).toBe(false);
    expect(seq.isLatest(second)).toBe(true);
  });
});

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
describe("screens use the decision functions and wire retry", () => {
  const more = read("../app/(tabs)/more.tsx");
  const detail = read("../app/workflows/[id].tsx");
  it("more screen", () => {
    expect(more).toContain("countsFromSettled(");
    expect(more).toContain("badgeView(");
    expect(more).toContain("counts.showBanner");
    expect(more).toContain("onPress={fetchCounts}");
    expect(more).not.toMatch(/badges stay at 0/);
  });
  it("workflow detail", () => {
    expect(detail).toContain("detailFailure(");
    expect(detail).toContain("detailView(");
    expect(detail).toContain("sequence.isLatest(");
    expect(detail).toContain("onAction={load}");
    expect(detail).not.toMatch(/catch\s*\{\s*\/\/\s*ignore/);
  });
});

const KEYS = ["loadState.failedTitle", "loadState.failedBody", "loadState.countUnavailable"];
function inlineDictionaries(): Record<string, Record<string, string>> {
  const file = ts.createSourceFile("i18n.ts", read("./i18n.ts"), ts.ScriptTarget.Latest, true);
  const out: Record<string, Record<string, string>> = {};
  for (const stmt of file.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      const name = decl.name.getText(file);
      if (!["EN", "TR", "ES", "DE", "FR", "AR"].includes(name) || !decl.initializer || !ts.isObjectLiteralExpression(decl.initializer)) continue;
      const dict: Record<string, string> = {};
      for (const prop of decl.initializer.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const key = ts.isStringLiteral(prop.name) || ts.isIdentifier(prop.name) ? prop.name.text : null;
        if (key && ts.isStringLiteralLike(prop.initializer)) dict[key] = prop.initializer.text;
      }
      out[name] = dict;
    }
  }
  return out;
}

describe("load error i18n keys are present and translated in every dictionary (no English fallback)", () => {
  const inline = inlineDictionaries();
  const dicts: Record<string, Record<string, string>> = {
    en: inline.EN, tr: inline.TR, "es-419": inline.ES, de: inline.DE, fr: inline.FR, ar: inline.AR,
    ...(EXTERNAL_DICTIONARIES as Record<string, Record<string, string>>),
  };
  it("covers all 14 locales", () => {
    expect(Object.keys(dicts).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });
  it.each(SUPPORTED_LOCALES)("%s", locale => {
    const dict = dicts[locale];
    for (const key of KEYS) {
      expect(Object.hasOwn(dict, key)).toBe(true);
      expect(dict[key].length).toBeGreaterThan(3);
      if (locale !== "en") expect(dict[key]).not.toBe(dicts.en[key]);
    }
    setLocale(locale, { persist: false });
    for (const key of KEYS) expect(t(key)).toBe(dict[key]);
    setLocale("en", { persist: false });
  });
});
