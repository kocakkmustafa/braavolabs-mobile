import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { ApiError } from "./api";
import { badgeText, combineStates, failed, succeeded } from "./loadState";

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

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
describe("screen sources do not swallow load errors", () => {
  const more = read("../app/(tabs)/more.tsx");
  const detail = read("../app/workflows/[id].tsx");
  it("more screen tracks error state and wires retry", () => {
    expect(more).toContain('from "../../lib/loadState"');
    expect(more).not.toMatch(/badges stay at 0/);
    expect(more).not.toMatch(/catch\s*\{\s*if \(!cancelled\) setDraftCount\(0\)/);
    expect(more).toContain('t("common.retry")');
    expect(more).toContain("loadState.failedTitle");
    expect(more).toContain("onPress={fetchCounts}");
  });
  it("workflow detail keeps error separate from not found and wires retry", () => {
    expect(detail).toContain('from "../../lib/loadState"');
    expect(detail).not.toMatch(/catch\s*\{\s*\/\/\s*ignore/);
    expect(detail).toContain("failed(");
    expect(detail).toContain("loadState.failedTitle");
    expect(detail).toContain('t("common.retry")');
    expect(detail).toContain("onAction={load}");
  });
});

describe("load error i18n keys exist in all locales", () => {
  it.each(SUPPORTED_LOCALES)("%s", locale => {
    setLocale(locale, { persist: false });
    for (const key of ["loadState.failedTitle", "loadState.failedBody", "loadState.countUnavailable"]) {
      expect(t(key)).not.toBe(key);
      expect(t(key).length).toBeGreaterThan(3);
    }
    setLocale("en", { persist: false });
  });
});
