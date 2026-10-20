import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
import { setLocale, SUPPORTED_LOCALES } from "./i18n";
import { currency } from "./format";
import { formatCost, answerMeta } from "./chat";
import { durationMilliseconds } from "./duration";
function actual(file: string, name: string) {
  const source = ts.createSourceFile(file, readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
  return runInNewContext(ts.transpileModule(fn.getText(source), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText + `\n${name};`, { exports: {}, currency });
}
const estimate = actual("app/workflows/[id].tsx", "fmtEstimateUsd"), spend = actual("app/runs/[id].tsx", "fmtSpendUsd");
afterEach(() => { vi.unstubAllGlobals(); setLocale("en", { persist: false }); });
it.each(SUPPORTED_LOCALES)("%s localizes actual Chat, run, estimate and millisecond unit values without converting currency", locale => {
  setLocale(locale, { persist: false });
  expect(formatCost("0.0012")).toBe(currency(.0012,4));
  expect(spend(12.5)).toBe(currency(12.5,2)); expect(estimate("0.123")).toBe(currency(.123,3));
  expect(durationMilliseconds(1250)).toBe(new Intl.NumberFormat(locale,{style:"unit",unit:"second",unitDisplay:"short",maximumFractionDigits:1}).format(1.25));
});
it.each([null,undefined,""," ","invalid",NaN,Infinity,{},true])("keeps unknown %j distinct from free in actual chat/estimate/duration paths", value => {
  expect(formatCost(value)).toBe("—"); expect(answerMeta({totalCostUsd:value})).toBe("—");
  expect(estimate(value)).toBe("—"); expect(durationMilliseconds(value)).toBe("—");
});
it("preserves real zero and signed financial values and has a deterministic unsupported-unit fallback", () => {
  expect(formatCost(0)).toBe("$0"); expect(estimate(0)).toBe("$0"); expect(estimate(-2)).toBe("-$2.00");
  vi.stubGlobal("Intl",{}); expect(durationMilliseconds(1250)).toBe("1.3 s");
});
