import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getPalette } from "./palette";
import { barPercentages, validSeries } from "./chartPresentation";
import { currency, percent, compactNumber } from "./format";
import { planTabRow, tabTextWidth, TAB_GAP, TAB_LETTER_SPACING } from "./tabRow";

// Execute actual component bodies/closures with controlled hooks/native nodes.
// This is not RN mounting, OS accessibility or pixel/keyboard/device acceptance.
type Node = { type: string; props: Record<string, any>; children: any[] };
function nodes(value: any): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  return value?.children ? [value, ...value.children.flatMap(nodes)] : [];
}
function fixture(file: string, name: string, mode: "light" | "dark" = "light", reduced = true) {
  const source = ts.createSourceFile(file, readFileSync(new URL(`../components/${file}.tsx`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
  const code = ts.transpileModule(fn.getText(source), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "fragment" } }).outputText + `\n${name};`;
  let index = 0, effects: Array<() => any> = [];
  const state: any[] = [], refs: any[] = [];
  const timing = vi.fn(() => ({ start: vi.fn(), stop: vi.fn() }));
  const Value = class { setValue = vi.fn(); stopAnimation = vi.fn(); interpolate = vi.fn(() => 0); constructor(public value: number) {} };
  const names = ["View", "Text", "Pressable", "ActivityIndicator", "TextInput", "Icon", "AnimatedView", "Modal", "GlassCard", "ScrollView", "KeyboardAvoidingView", "Svg", "Defs", "LinearGradient", "Stop", "Rect", "Path", "Button"];
  const context: Record<string, any> = {
    ...Object.fromEntries(names.map(name => [name, name])), exports: {}, fragment: "Fragment", setTimeout, clearTimeout,
    element: (type: string, props: Record<string, any> | null, ...children: any[]) => ({ type, props: props ?? {}, children }),
    useKeptText: () => {}, useTheme: () => ({ colors: getPalette(mode) }), useReducedMotion: () => reduced,
    useT: () => (key: string) => key, useLocale: () => "en", layoutIsRtl: () => false,
    useState: (initial: any) => { const slot = index++; if (!(slot in state)) state[slot] = initial; return [state[slot], (value: any) => { state[slot] = typeof value === "function" ? value(state[slot]) : value; }]; },
    useRef: (initial: any) => { const slot = index++; return refs[slot] ??= { current: initial }; },
    useEffect: (effect: () => any) => { effects.push(effect); },
    useWindowDimensions: () => ({ fontScale: 3.5 }), Platform: { OS: "ios" }, I18nManager: { isRTL: false },
    Animated: { Value, timing },
    Haptics: { selectionAsync: vi.fn(async () => {}), impactAsync: vi.fn(async () => {}), ImpactFeedbackStyle: { Light: "light" } },
    compactNumber, barPercentages, validSeries, planTabRow, TAB_GAP, TAB_LETTER_SPACING,
  };
  if (name === "AIConsentSheet") Object.assign(context, { useConsentDecision: () => false, useDisclosureLink: () => ({ openPrivacy: vi.fn() }), AI_PROVIDERS: "Named providers", useAppStore: Object.assign((select: any) => select({ token: "synthetic", sessionGeneration: 0, consentSheetVisible: true }), { subscribe: vi.fn() }), getAuthSessionSnapshot: () => ({ token: "synthetic" }), isAuthSessionCurrent: () => true });
  if (name === "ReportOutputBody") Object.assign(context, { REASON_KEYS: ["harmful", "inaccurate", "spam", "other"], useAppStore: (select: any) => select({ token: "synthetic" }) });
  if (name === "AccountDeletionNotice") Object.assign(context, { useAccountDeletionNotice: () => ({ appleAccessRemovalRequired: false }), dismissAccountDeletionNotice: vi.fn() });
  const component = runInNewContext(code, context);
  return { timing, refs, context, render: (props: Record<string, any> = {}) => { index = 0; effects = []; return component(props) as Node; }, flush: () => effects.map(effect => effect()) };
}

afterEach(() => vi.useRealTimers());

function reportOwnerFixture() {
  let state = { sessionGeneration: 1, token: "synthetic", user: { id: "A" }, tenantId: "tenant-A", hydrated: true };
  const useAppStore = Object.assign((select: any) => select(state), { getState: () => state });
  const file = ts.createSourceFile("store.ts", readFileSync(new URL("./store.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const functions = ["getAuthSessionSnapshot", "isAuthSessionCurrent"].map(name => file.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!.getText(file));
  const code = ts.transpileModule(functions.join("\n"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const helpers = runInNewContext(code + "\nexports;", { exports: {}, useAppStore });
  const target = "draft:synthetic-A", scope = JSON.stringify([1, "A", "tenant-A", target]), currentScope = { current: scope };
  const f = fixture("ReportOutput", "ReportOutputBody");
  const report = vi.fn(), haptic = vi.fn(async () => {});
  Object.assign(f.context, { ...helpers, useAppStore, REASON_KEYS: ["harmful", "inaccurate", "spam", "other"], api: { reportContent: report }, Haptics: { notificationAsync: haptic, NotificationFeedbackType: { Success: "success" } } });
  const render = () => f.render({ target, scope, currentScope });
  const submit = (tree: Node) => nodes(tree).find(n => n.type === "Button" && n.children.includes("report.submit"))!.props.onPress;
  return { f, report, haptic, render, submit, scope, target, currentScope, useAppStore, helpers, change: (next: Partial<typeof state>) => { state = { ...state, ...next }; } };
}

describe("F02 report modal owner/resource boundary", () => {
  it("uses a new keyed body for a new owner or resource; token refresh keeps the body", () => {
    const owner = reportOwnerFixture(), f = fixture("ReportOutput", "ReportOutputRow");
    Object.assign(f.context, { useAppStore: owner.useAppStore, ReportOutputBody: "ReportOutputBody" });
    const first = f.render({ target: owner.target });
    owner.change({ token: "rotated" }); expect(f.render({ target: owner.target }).props.key).toBe(first.props.key);
    expect(f.render({ target: "draft:other" }).props.key).not.toBe(first.props.key);
    owner.change({ sessionGeneration: 2, user: { id: "B" }, tenantId: "tenant-B" });
    expect(f.render({ target: owner.target }).props.key).not.toBe(first.props.key);
    owner.change({ token: "" }); expect(f.render({ target: owner.target })).toBeNull();
  });
  it.each(["success", "failure"])("ignores a late %s after account switch, including reused bearer", async outcome => {
    const owner = reportOwnerFixture();
    let resolve!: (value: any) => void, reject!: (value: any) => void;
    owner.report.mockImplementation(() => new Promise((ok, fail) => { resolve = ok; reject = fail; }));
    const initial = owner.render(); owner.f.flush();
    nodes(initial).find(n => n.type === "Pressable")!.props.onPress();
    const submit = owner.submit(owner.render()), pending = submit();
    submit(); expect(owner.report).toHaveBeenCalledTimes(1);
    owner.change({ sessionGeneration: 2, user: { id: "B" }, tenantId: "tenant-B" });
    if (outcome === "success") resolve({ acknowledged: true }); else reject(new Error("late"));
    await pending;
    expect(nodes(owner.render()).some(n => n.type === "Text" && n.children.includes("report.thanks"))).toBe(false);
    expect(nodes(owner.render()).some(n => n.props.accessibilityRole === "alert")).toBe(false);
    expect(owner.haptic).not.toHaveBeenCalled();
    await submit(); expect(owner.report).toHaveBeenCalledTimes(1);
  });
  it("cancels delayed close on unmount and retains legitimate acknowledged report behavior", async () => {
    vi.useFakeTimers(); const owner = reportOwnerFixture();
    // Use the current fake timer boundary in the controlled component.
    Object.assign(owner.f.context, { setTimeout, clearTimeout });
    owner.report.mockResolvedValue({ acknowledged: true });
    const tree = owner.render(), cleanup = owner.f.flush()[0], submit = owner.submit(tree);
    await submit();
    expect(owner.haptic).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(1);
    cleanup(); expect(vi.getTimerCount()).toBe(0);
    await submit(); expect(owner.report).toHaveBeenCalledOnce();
  });
  it("does not call a non-acknowledged response success and permits explicit retry", async () => {
    const owner = reportOwnerFixture(); owner.report.mockResolvedValueOnce({ acknowledged: false }).mockResolvedValueOnce({ acknowledged: true });
    await owner.submit(owner.render())();
    expect(nodes(owner.render()).some(n => n.props.accessibilityRole === "alert")).toBe(true);
    expect(owner.haptic).not.toHaveBeenCalled();
    await owner.submit(owner.render())(); expect(owner.report).toHaveBeenCalledTimes(2);
    const cleanup = owner.f.flush()[0]; cleanup();
  });
});

describe("truthful numerical and chart presentation", () => {
  it.each([null, undefined, "", "   ", "bad", NaN, Infinity])("does not invent a zero for %s", value => {
    expect(currency(value)).toBe("—"); expect(percent(value)).toBe("—"); expect(compactNumber(value)).toBe("—");
  });
  it("keeps real zero, numeric DB strings and signed amounts", () => {
    expect(currency(0)).not.toBe("—"); expect(currency("1.25")).toContain("1.25");
    expect(percent("0.25")).toBe("25%"); expect(currency(-2)).toContain("2.00");
  });
  it("never emits negative/NaN/infinite chart geometry", () => {
    expect(barPercentages([-1, 0, 1, NaN, Infinity])).toEqual([0, 0, 100, 0, 0]);
    expect(barPercentages([])).toEqual([]);
    expect(validSeries([1, 2])).toBe(true); expect(validSeries([1, NaN, 3])).toBe(false);
  });
});

for (const mode of ["light", "dark"] as const) {
  it(`${mode}: disabled form input has a state and focused outline`, () => {
    const f = fixture("Input", "Input", mode);
    let tree = f.render({ editable: false, accessibilityLabel: "Email" });
    let input = nodes(tree).find(n => n.type === "TextInput")!;
    expect(input.props.editable).toBe(false); expect(input.props.accessibilityState.disabled).toBe(true);
    expect(tree.props.style.opacity).toBeLessThan(1);
    tree = f.render({ accessibilityLabel: "Email" }); input = nodes(tree).find(n => n.type === "TextInput")!;
    input.props.onFocus({}); tree = f.render({ accessibilityLabel: "Email" });
    expect(tree.props.style.borderColor).toBe(getPalette(mode).primary);
  });
  it(`${mode}: long labels wrap and disabled actions cannot dispatch`, () => {
    const f = fixture("Button", "Button", mode), onPress = vi.fn();
    const tree = f.render({ children: "Long multilingual action label", disabled: true, onPress });
    expect(tree.props.accessibilityState.disabled).toBe(true); tree.props.onPress(); expect(onPress).not.toHaveBeenCalled();
    expect(nodes(tree).find(n => n.type === "Text")!.props.style).toMatchObject({ flexShrink: 1, textAlign: "center" });
  });
  it(`${mode}: tabs expose selection and permit large-text rows`, () => {
    const f = fixture("SegmentedTabs", "SegmentedTabs", mode), tree = f.render({ options: [{ label: "A long localized label", value: "one", count: 3 }, { label: "Other", value: "two" }], value: "one", onChange: vi.fn() });
    expect(tree.props.style.flexWrap).toBe("wrap");
    const tabs = nodes(tree).filter(n => n.type === "Pressable");
    expect(tabs.map(n => n.props.accessibilityRole)).toEqual(["tab", "tab"]);
    expect(tabs.map(n => n.props.accessibilityState.selected)).toEqual([true, false]);
  });
}

it.each([
  ["Needs approval", 1, 390], ["Freigabe nötig", 1, 390], ["بانتظار الموافقة", 1, 390],
  ["Needs approval", 3.1, 390], ["Freigabe nötig", 2, 360], ["بانتظار الموافقة", 3.1, 390],
  ["Czeka na zatwierdzenie", 3.1, 390],
])("tab names break between words: %s at %s on %s points", (label, fontScale, width) => {
  const f = fixture("SegmentedTabs", "SegmentedTabs");
  f.context.useWindowDimensions = () => ({ fontScale, width });
  const tree = f.render({ options: [{ label: "Ok", value: "one" }, { label, value: "two", count: 3 }], value: "one", onChange: vi.fn() });
  const tab = nodes(tree).filter(n => n.type === "Pressable")[1]!;
  const name = nodes(tab).find(n => n.type === "Text")!.props.style;
  const longest = Math.max(...label.split(" ").map(word => tabTextWidth(word, name.textTransform === "uppercase", name.fontSize)));
  expect(tab.props.style.minWidth).toBeGreaterThanOrEqual(longest * fontScale);
  expect(tab.props.style.minWidth).toBeLessThanOrEqual(width - 40);
});

it.each([true, false])("toggle respects reduced-motion=%s and has a 48-point hit box", reduced => {
  const f = fixture("Toggle", "Toggle", "light", reduced), changed = vi.fn();
  const tree = f.render({ value: true, disabled: true, onValueChange: changed });
  expect(tree.props.style).toMatchObject({ minWidth: 48, minHeight: 48 });
  tree.props.onPress(); expect(changed).not.toHaveBeenCalled();
  const cleanups = f.flush();
  expect(f.timing).toHaveBeenCalledTimes(reduced ? 0 : 1);
  if (reduced) expect(f.refs[0].current.setValue).toHaveBeenCalledWith(1);
  else { cleanups[0](); expect(f.timing.mock.results[0].value.stop).toHaveBeenCalledOnce(); }
});

for (const [file, name] of [["AskModelPicker", "AskModelPicker"], ["AIConsentSheet", "AIConsentSheet"], ["ReportOutput", "ReportOutputBody"], ["AccountDeletionNotice", "AccountDeletionNotice"]]) {
  it.each([true, false])(`${name} honors reduced-motion=%s at the Modal boundary`, reduced => {
    const f = fixture(file, name, "dark", reduced);
    const tree = f.render({ selection: null, options: [], status: "ready", onCancelLoad: vi.fn(), target: "synthetic", scope: "synthetic", currentScope: { current: "synthetic" } });
    const modal = nodes(tree).find(n => n.type === "Modal")!;
    expect(modal).toBeDefined();
    expect(modal.props.animationType).toBe(reduced ? "none" : ["AIConsentSheet", "AskModelPicker"].includes(name) ? "slide" : "fade");
    expect(nodes(tree).some(n => n.props.accessibilityViewIsModal)).toBe(true);
  });
}
