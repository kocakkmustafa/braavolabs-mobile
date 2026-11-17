import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { api, setApiRefreshHook, setOfflineModeAccessor, type CompanyActivityItem } from "./api";
import { setLocale } from "./i18n";
import { colors, describeAction, iconForAction } from "./theme";
import { timeAgo } from "./timeAgo";
import { companyActivityActor, companyActivityPresentation } from "./companyActivity";

type Props = Record<string, any>;
type Node = { type: string; props: Props; children: unknown[] };
const rowSource = readFileSync(new URL("../components/CompanyActivityRow.tsx", import.meta.url), "utf8");
const oldRowSource = readFileSync(new URL("../components/ActivityRow.tsx", import.meta.url), "utf8");
const screenSource = readFileSync(new URL("../app/companies/[id].tsx", import.meta.url), "utf8");

beforeEach(() => setLocale("en", { persist: false }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setLocale("tr", { persist: false }); });

describe("api.companyActivity -> activity-feed", () => {
  it("calls the sanitized endpoint (not the legacy /activity) and returns items", async () => {
    const body = { items: [{ id: "a1", action: "run.completed", at: "2026-11-01T00:00:00Z", actor: "system", summary: "Run completed" }], nextCursor: null };
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body });
    vi.stubGlobal("fetch", fetchSpy);
    setOfflineModeAccessor(null); setApiRefreshHook(null);
    expect(await api.companyActivity("tok", "c1", 10)).toEqual(body);
    const url = String(fetchSpy.mock.calls[0]![0]);
    expect(url).toContain("/companies/c1/activity-feed?limit=10");
    expect(url).not.toMatch(/\/activity\?/);
  });
  it("offline mock answers the new {items,nextCursor} shape", async () => {
    vi.resetModules();
    vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
    try {
      const fresh = await import("./api");
      const r = await fresh.api.companyActivity("tok", "c1", 10);
      expect(Array.isArray(r.items)).toBe(true);
      expect(r.nextCursor).toBeNull();
      expect((r as any).logs).toBeUndefined();
    } finally { vi.unstubAllEnvs(); vi.resetModules(); }
  });
  it("dashboard activity keeps the legacy {logs,total} path", async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ logs: [], total: 0 }) });
    vi.stubGlobal("fetch", fetchSpy);
    setOfflineModeAccessor(null); setApiRefreshHook(null);
    await api.activityLog("tok", 5, 0);
    expect(String(fetchSpy.mock.calls[0]![0])).toContain("/dashboard/activity?limit=5&offset=0");
  });
});

describe("presentation", () => {
  const item = (o: Partial<CompanyActivityItem>): CompanyActivityItem =>
    ({ id: "i", action: "run.completed", at: "2026-11-01T00:00:00Z", summary: "Run completed", ...o });
  it("hides actor identity", () => {
    expect(companyActivityActor("system")).toBe("System");
    expect(companyActivityActor("cmpfgq1sm0005pc01v0pqq5kf")).toBe("Team member");
    expect(companyActivityActor(undefined)).toBe("");
    setLocale("tr", { persist: false });
    expect(companyActivityActor("system")).toBe("Sistem");
    expect(companyActivityActor("user_123")).toBe("Ekip üyesi");
  });
  it("uses localized verb for known action and summary for unknown", () => {
    setLocale("tr", { persist: false });
    expect(companyActivityPresentation(item({}), colors).label).toBe("Tamamlandı");
    expect(companyActivityPresentation(item({ action: "billing.x", summary: "Event (billing.x)" }), colors).label).toBe("Event (billing.x)");
  });
});

describe("component", () => {
  it("renders from at/summary/actor without payload dependency", () => {
    expect(rowSource).not.toMatch(/payload|createdAt/);
    const file = ts.createSourceFile("f.tsx", rowSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const fn = file.statements.find((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === "CompanyActivityRow")!;
    const code = ts.transpileModule(fn.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText;
    const element = (type: string, props: Props | null, ...children: unknown[]): Node => ({ type, props: props ?? {}, children });
    const Row = runInNewContext(code + "\nCompanyActivityRow;", {
      exports: {}, element, Text: "Text", View: "View", Icon: "Icon",
      useTheme: () => ({ colors }), useWindowDimensions: () => ({ fontScale: 1 }),
      companyActivityPresentation: (i: CompanyActivityItem, c: any) => companyActivityPresentation(i, c), timeAgo,
    }) as (p: Props) => Node;
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-01T01:00:00Z"));
    const text = (n: unknown): string => typeof n === "string" ? n : n && typeof n === "object" ? (n as Node).children.map(text).join("") : "";
    const out = text(Row({ item: { id: "i", action: "run.completed", at: "2026-11-01T00:00:00Z", actor: "cmpfgq1sm0005pc01v0pqq5kf", summary: "Run completed" }, isLast: true }));
    expect(out).toContain("Completed");
    expect(out).toContain("Team member");
    expect(out).not.toContain("cmpfgq1sm0005pc01v0pqq5kf");
  });
  it("screen reads items, ignores nextCursor", () => {
    expect(screenSource).toContain("d.items");
    expect(screenSource).not.toContain("d.logs");
  });
  it("legacy ActivityRow still renders the dashboard log shape", () => {
    const file = ts.createSourceFile("f.tsx", oldRowSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const fn = file.statements.find((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === "ActivityRow")!;
    const code = ts.transpileModule(fn.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText;
    const element = (type: string, props: Props | null, ...children: unknown[]): Node => ({ type, props: props ?? {}, children });
    const Row = runInNewContext(code + "\nActivityRow;", {
      exports: {}, element, Text: "Text", View: "View", Icon: "Icon",
      useTheme: () => ({ colors }), useWindowDimensions: () => ({ fontScale: 1 }),
      describeAction, iconForAction, timeAgo,
    }) as (p: Props) => Node;
    const text = (n: unknown): string => typeof n === "string" ? n : n && typeof n === "object" ? (n as Node).children.map(text).join("") : "";
    const out = text(Row({ log: { id: "l", action: "run.completed", actor: "x", payload: { target: "Helio" }, createdAt: "2026-11-01T00:00:00Z" } }));
    expect(out).toContain("Completed");
    expect(out).toContain("Helio");
  });
  it("tolerates missing summary, undefined action, invalid at, empty items", () => {
    const base = { id: "i", at: "garbage" } as any;
    expect(companyActivityPresentation({ ...base, action: "x.y", summary: "" }, colors).label).toBe("x.y");
    expect(companyActivityPresentation({ ...base, action: "x.y" }, colors).label).toBe("x.y");
    expect(() => companyActivityPresentation({ ...base, summary: "S" }, colors)).not.toThrow();
    expect(companyActivityPresentation({ ...base, summary: "S" }, colors).label).toBe("S");
    expect(timeAgo("garbage")).toBe("\u2014");
    expect(screenSource).toContain("d.items ?? []");
  });
});
