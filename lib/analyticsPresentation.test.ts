import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { getPalette } from "./palette";
import { compactNumber, currency, percent, initials } from "./format";
import { validSeries } from "./chartPresentation";
import { figureSize, tileRow } from "./tileRow";

type Node = { type: string; props: Record<string, any>; children: any[] };
function nodes(value: any): Node[] { return Array.isArray(value) ? value.flatMap(nodes) : value?.children ? [value, ...value.children.flatMap(nodes)] : []; }
const source = ts.createSourceFile("analytics.tsx", readFileSync(new URL("../app/analytics/index.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function compile(name: string) {
  const fn = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
  return ts.transpileModule(fn.getText(source), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText + `\n${name};`;
}
// Actual TSX bodies and store owner helpers. Hooks/native views are controlled
// Node records; this does not mount React Native or exercise a real account.
function fixture(name = "AnalyticsBody", reduced = true) {
  let owner = { sessionGeneration: 1, token: "same-bearer", user: { id: "A" }, tenantId: "tenant-A", hydrated: true };
  const useAppStore = Object.assign((select: any) => select(owner), { getState: () => owner });
  const store = ts.createSourceFile("store.ts", readFileSync(new URL("./store.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const helperCode = ["getAuthSessionSnapshot", "isAuthSessionCurrent"].map(name => store.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!.getText(store)).join("\n");
  const helpers = runInNewContext(ts.transpileModule(helperCode, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText + "\nexports;", { exports: {}, useAppStore });
  let cursor = 0, effects: Array<() => any> = [];
  const state: any[] = [], refs: any[] = [], writes = vi.fn();
  const api = { agentPerformance: vi.fn(async () => ({ agents: [], toolDistribution: [] })), listRuns: vi.fn(async () => ({ runs: [] })), finance: vi.fn(async () => ({ totalCostUsd: 0 })) };
  const timing = vi.fn(() => ({ start: vi.fn(), stop: vi.fn() }));
  class Value { constructor(public value: number) {} setValue = vi.fn(); stopAnimation = vi.fn(); interpolate = vi.fn(() => 0); }
  const context = {
    exports: {}, ...helpers, useAppStore, api, compactNumber, currency, percent, initials, validSeries, figureSize, tileRow, useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }), durationMilliseconds: () => "fixture-duration",
    useTheme: () => ({ colors: getPalette("light"), gradients: { brand: ["a", "b", "c"] } }), useT: () => (key: string) => key,
    useReducedMotion: () => reduced, useCallback: (fn: any) => fn,
    useState: (initial: any) => { const i = cursor++; if (!(i in state)) state[i] = initial; return [state[i], (value: any) => { writes(i, value); state[i] = typeof value === "function" ? value(state[i]) : value; }]; },
    useRef: (initial: any) => { const i = cursor++; return refs[i] ??= { current: initial }; }, useEffect: (effect: () => any) => effects.push(effect),
    Animated: { Value, timing }, Haptics: { impactAsync: vi.fn(async () => {}), ImpactFeedbackStyle: { Light: "light" } },
    element: (type: string, props: Record<string, any> | null, ...children: any[]) => ({ type, props: props ?? {}, children }),
    ...Object.fromEntries(["View", "Text", "GlassCard", "BackHeader", "ScrollView", "RefreshControl", "KpiCard", "Skeleton", "SparkLine", "EmptyState", "AgentBar", "Stat", "SectionHead", "MeshBackground", "LinearGradient", "AnimatedView", "AnalyticsBody"].map(name => [name, name])),
  };
  const component = runInNewContext(compile(name), context);
  const scope = JSON.stringify([1, "A", "tenant-A"]);
  return { api, state, refs, writes, timing, render: (props: any = {}) => { cursor = 0; effects = []; return component({ scope, ...props }) as Node; }, flush: () => effects.map(effect => effect()), change: (next: Partial<typeof owner>) => { owner = { ...owner, ...next }; } };
}
const refresh = (tree: Node) => nodes(tree).find(n => n.type === "ScrollView")!.props.refreshControl.props.onRefresh;
const kpis = (tree: Node) => nodes(tree).filter(n => n.type === "KpiCard").map(n => n.props.value);
const refreshing = (tree: Node) => nodes(tree).find(n => n.type === "ScrollView")!.props.refreshControl.props.refreshing;

describe("analytics presentation and owner boundary", () => {
  it("keys account data by owner while preserving same-owner token refresh", () => {
    const f = fixture("AnalyticsScreen"), first = f.render();
    f.change({ token: "new-bearer" }); expect(f.render().props.key).toBe(first.props.key);
    f.change({ sessionGeneration: 2, user: { id: "B" }, tenantId: "tenant-B" }); expect(f.render().props.key).not.toBe(first.props.key);
    f.change({ token: "" }); expect(f.render()).toBeNull();
  });
  it("renders unavailable before data and after failure, preserving real zero", async () => {
    const f = fixture(); expect(kpis(f.render())).toEqual(["—", "—"]);
    f.api.finance.mockRejectedValueOnce(new Error("synthetic"));
    await refresh(f.render())();
    const failed = f.render(); expect(kpis(failed)).toEqual(["0", "—"]);
    expect(nodes(failed).some(n => n.props.accessibilityRole === "alert")).toBe(true);
    await refresh(f.render())(); expect(kpis(f.render())).toEqual(["0", "$0.0"]);
  });
  it("does not turn an unavailable performance/run response into no tools, no agents or too few runs", async () => {
    const f = fixture();
    expect(nodes(f.render()).some(n=>n.type==="EmptyState"&&n.props.title==="analytics.noToolCalls")).toBe(false);
    f.api.agentPerformance.mockRejectedValueOnce(new Error("unavailable"));
    f.api.listRuns.mockRejectedValueOnce(new Error("unavailable"));
    await refresh(f.render())();const tree=f.render();
    expect(nodes(tree).filter(n=>n.type==="EmptyState").map(n=>n.props.title)).toEqual(["status.unknown","status.unknown","status.unknown"]);
    expect(nodes(tree).some(n=>n.type==="Text"&&n.children.includes("analytics.needTwoRuns"))).toBe(false);
    expect(kpis(tree)[0]).toBe("—");
  });
  it.each(["success", "failure"])("ignores late %s after an owner switch with a reused bearer, before wrapper rerender", async outcome => {
    const f = fixture(); let ok!: (value: any) => void, fail!: (value: any) => void;
    f.api.finance.mockImplementationOnce(() => new Promise((resolve, reject) => { ok = resolve; fail = reject; }));
    const handler = refresh(f.render()), pending = handler();
    f.change({ sessionGeneration: 2, user: { id: "B" }, tenantId: "tenant-B" });
    const calls = f.writes.mock.calls.length;
    if (outcome === "success") ok({ totalCostUsd: 99 }); else fail(new Error("late"));
    await pending; expect(f.writes).toHaveBeenCalledTimes(calls);
    await handler(); expect(f.api.finance).toHaveBeenCalledTimes(1);
  });
  it("does not draw a line across unknown run cost", async () => {
    const f = fixture(); f.api.listRuns.mockResolvedValueOnce({ runs: [{ costUsd: 2 }, { costUsd: null }] } as any);
    await refresh(f.render())(); const tree = f.render();
    expect(nodes(tree).some(n => n.type === "SparkLine")).toBe(false);
    expect(nodes(tree).some(n => n.type === "Text" && n.children.includes("status.unknown"))).toBe(true);
  });
  it.each(["success", "failure"])("older same-owner refresh %s cannot dismiss the newer refresh spinner", async outcome => {
    const f = fixture(); let firstOk!: (value:any)=>void, firstFail!: (error:Error)=>void, secondOk!: (value:any)=>void;
    f.api.finance.mockImplementationOnce(()=>new Promise((ok,fail)=>{firstOk=ok;firstFail=fail;})).mockImplementationOnce(()=>new Promise(ok=>{secondOk=ok;}));
    const a = refresh(f.render())(), b = refresh(f.render())();
    if(outcome==="success")firstOk({totalCostUsd:1});else firstFail(new Error("old failure"));
    await a; expect(refreshing(f.render())).toBe(true); expect(kpis(f.render())[1]).toBe("—");
    secondOk({totalCostUsd:2});await b;expect(refreshing(f.render())).toBe(false);expect(kpis(f.render())[1]).toBe("$2.0");
  });
  it("a newer automatic load finishes a spinner inherited from an older refresh", async () => {
    const f = fixture(); let oldOk!:(value:any)=>void,newOk!:(value:any)=>void;
    f.api.finance.mockImplementationOnce(()=>new Promise(ok=>{oldOk=ok;})).mockImplementationOnce(()=>new Promise(ok=>{newOk=ok;}));
    const pending = refresh(f.render())();
    f.render(); f.flush(); // actual automatic useEffect invokes the newer load
    oldOk({totalCostUsd:1});await pending;expect(refreshing(f.render())).toBe(true);
    newOk({totalCostUsd:3});for(let i=0;i<12;i++)await Promise.resolve();
    expect(refreshing(f.render())).toBe(false);expect(kpis(f.render())[1]).toBe("$3.0");
  });
  it.each([true, false])("AgentBar reduced-motion=%s is static or cancellable, with a full label", reduced => {
    const f = fixture("AgentBar", reduced);
    let tree = f.render({ label: "A very long translated category", value: 2, maxValue: 4, animate: true });
    const track = nodes(tree).find(n => n.props.onLayout)!; track.props.onLayout({ nativeEvent: { layout: { width: 120 } } });
    tree = f.render({ label: "A very long translated category", value: 2, maxValue: 4, animate: true }); const cleanups = f.flush();
    expect(tree.props.accessibilityLabel).toBe("A very long translated category: 2");
    expect(nodes(tree).filter(n => n.type === "Text").every(n => n.props.numberOfLines === undefined)).toBe(true);
    expect(f.timing).toHaveBeenCalledTimes(reduced ? 0 : 1);
    if (reduced) expect(f.refs[0].current.setValue).toHaveBeenCalledWith(.5);
    else { cleanups[0](); expect(f.timing.mock.results[0].value.stop).toHaveBeenCalledOnce(); }
  });
});
