import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";

vi.mock("react-native", () => ({
  I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
import { t } from "./i18n";
import { badgeView, countsFromSettled, createSequence, detailFailure, detailView, LOADING, showStaleNotice } from "./loadState";
import { getCompanyRunBlockKey } from "./companyLifecycle";

// Render-level tests for YENI-21: the ACTUAL screen source (More tab and workflow
// detail) is extracted, compiled and run with inert hooks and host nodes, then the
// produced tree is read. This proves what the screens draw for error vs empty vs
// ready; it is NOT RN mounting or native accessibility.

type Props = Record<string, unknown>;
type Node = { type: unknown; props: Props; children: unknown[] };
type Mutate = (code: string) => string;

const repo = new URL("../", import.meta.url);
function declaration(path: string, name: string) {
  const file = ts.createSourceFile(path, readFileSync(new URL(path, repo), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = file.statements.find(node =>
    (ts.isFunctionDeclaration(node) && node.name?.text === name)
    || (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(file) === name)));
  if (!found) throw Error(`Missing actual declaration: ${path}#${name}`);
  return found.getText(file).replace(/^export default /, "").replace(/^export /, "");
}
function compile(text: string) {
  return ts.transpileModule(text, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
  } }).outputText;
}
// Function components render eagerly; host/stub components stay as string nodes.
const element = (type: unknown, props: Props | null, ...children: unknown[]): unknown => {
  const p = props ?? {};
  if (typeof type === "function") return (type as (p: Props) => unknown)({ ...p, children: children.length === 1 ? children[0] : children });
  return { type, props: p, children } as Node;
};
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const node = value as Node;
  return [node, ...node.children.flatMap(nodes)];
}
function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(text).join("");
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (value && typeof value === "object" && "children" in value) return text((value as Node).children);
  return "";
}
function harness() {
  const values: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const effects: (() => unknown)[] = [];
  let slot = 0, ref = 0, first = true;
  return {
    begin: () => { slot = 0; ref = 0; },
    end: () => { first = false; },
    effects,
    hooks: {
      useState: (initial: unknown) => {
        const i = slot++;
        if (!(i in values)) values[i] = typeof initial === "function" ? initial() : initial;
        return [values[i], (next: unknown) => { values[i] = typeof next === "function" ? (next as (v: unknown) => unknown)(values[i]) : next; }];
      },
      useRef: (initial: unknown) => (refs[ref] ??= { current: initial }, refs[ref++]),
      useCallback: (fn: unknown) => fn,
      useEffect: (fn: () => unknown) => { if (first) effects.push(fn); },
    },
  };
}
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)); };
const colors = new Proxy({}, { get: () => "#000" });
const stubs = Object.fromEntries(["View", "Text", "Pressable", "ScrollView", "KeyboardAvoidingView", "RefreshControl", "MeshBackground", "Header", "BackHeader",
  "Icon", "GlassCard", "Button", "StatusPill", "Skeleton", "EmptyState", "SectionHead", "AnimatedView", "ArcNode", "PipelineStep",
  "CostEstimateRow", "DigestCard", "RunCostConsentSheet", "Fragment"].map(n => [n, n]));
const run = (code: string, ctx: Props) => runInNewContext(code, { exports: {}, element, ...stubs, ...ctx });

// ── More tab ──────────────────────────────────────────────────────────────────
const moreSource = ["initials", "SectionLabel", "IconTile", "Badge", "WorkflowRow", "MoreScreen"]
  .map(n => declaration("app/(tabs)/more.tsx", n)).join("\n");
type Result = unknown;
const draftsRow = () => t("nav.drafts");
const risksRow = () => t("more.risk");

async function renderMore(api: { drafts: () => Promise<number>; risks: () => Promise<number> }, mutate: Mutate = c => c) {
  const h = harness();
  const listDrafts = vi.fn(async () => Array.from({ length: await api.drafts() }, () => ({ status: "PENDING" })));
  const listCompanies = vi.fn(async () => [{ id: "c1", status: "ACTIVE" }]);
  const riskEvents = vi.fn(async () => Array.from({ length: await api.risks() }, () => ({ severity: "HIGH" })));
  const Screen = run(`${mutate(compile(moreSource))}\nMoreScreen;`, {
    ...h.hooks, useTheme: () => ({ colors }), useT: () => t, radii: { lg: 1, pill: 1 },
    useRouter: () => ({ push: vi.fn() }), useAppStore: (sel: (s: unknown) => unknown) => sel({ user: { name: "A B", email: "a@b.c" }, token: "tok" }),
    api: { listCompanies, listDrafts, riskEvents }, Haptics: { selectionAsync: vi.fn() },
    countsFromSettled, badgeView, LOADING,
  }) as () => unknown;
  const draw = () => { h.begin(); const tree = Screen(); h.end(); return tree; };
  draw();
  h.effects.forEach(fn => fn());
  await flush();
  return { tree: draw(), draw, listCompanies, riskEvents };
}
function rowParts(tree: unknown, title: string) {
  const row = nodes(tree).find(n => n.type === "Pressable" && String(n.props.accessibilityLabel ?? "").startsWith(title));
  expect(row, `row ${title}`).toBeDefined();
  const badge = nodes(row).find(n => n.type === "View" && text(n).includes("◆"));
  return { badgeText: badge ? text(badge) : null, badgeLabel: badge?.props.accessibilityLabel as string | undefined };
}
const banner = (tree: unknown) => nodes(tree).find(n => n.props.accessibilityRole === "alert");
const retryButton = (tree: unknown) => nodes(banner(tree)).find(n => n.type === "Pressable");
const allText = (tree: unknown) => nodes(tree).filter(n => n.type === "Text").map(text);
const boom = () => Promise.reject(Object.assign(new Error("net"), { status: 500 }));

// Everything that must hold when both counters failed; returns violations.
function bothFailedProblems(tree: unknown): string[] {
  const out: string[] = [];
  for (const title of [draftsRow(), risksRow()]) {
    const { badgeText, badgeLabel } = rowParts(tree, title);
    if (badgeText !== "◆ —") out.push(`${title}: badge ${String(badgeText)}`);
    if (badgeLabel !== t("loadState.countUnavailable")) out.push(`${title}: label ${String(badgeLabel)}`);
  }
  if (!banner(tree)) out.push("no banner");
  if (!allText(tree).includes(t("loadState.failedBody"))) out.push("no warning text");
  if (!retryButton(tree)) out.push("no retry");
  return out;
}

describe("More tab actual render: error vs empty", () => {
  it("renders an em dash with an accessible label, a warning and a retry that reloads when both counters fail", async () => {
    const { tree, listCompanies } = await renderMore({ drafts: boom, risks: boom });
    expect(bothFailedProblems(tree)).toEqual([]);
    expect(allText(tree)).not.toContain("◆ 0");
    expect(allText(tree)).toContain(t("loadState.failedTitle"));
    expect(retryButton(tree)!.props.accessibilityLabel).toBe(t("common.retry"));
    expect(allText(tree)).toContain(t("common.retry"));
    const before = listCompanies.mock.calls.length;
    await (retryButton(tree)!.props.onPress as () => Promise<void>)();
    expect(listCompanies.mock.calls.length).toBe(before + 1);
  });

  it("does not show 0 for the counter that failed on a partial failure while the other counter shows its value", async () => {
    const { tree } = await renderMore({ drafts: boom, risks: async () => 3 });
    expect(rowParts(tree, draftsRow())).toEqual({ badgeText: "◆ —", badgeLabel: t("loadState.countUnavailable") });
    expect(rowParts(tree, risksRow())).toEqual({ badgeText: "◆ 3", badgeLabel: undefined });
    expect(banner(tree)).toBeDefined();
    expect(retryButton(tree)).toBeDefined();

    const other = await renderMore({ drafts: async () => 2, risks: boom });
    expect(rowParts(other.tree, draftsRow())).toEqual({ badgeText: "◆ 2", badgeLabel: undefined });
    expect(rowParts(other.tree, risksRow()).badgeText).toBe("◆ —");
  });

  it("draws no error affordance and no fake dash for a successful empty result, and still shows real counts", async () => {
    const { tree } = await renderMore({ drafts: async () => 0, risks: async () => 0 });
    // A genuine zero hides the badge by design; it must never turn into an error dash.
    expect(rowParts(tree, draftsRow()).badgeText).toBeNull();
    expect(rowParts(tree, risksRow()).badgeText).toBeNull();
    expect(banner(tree)).toBeUndefined();
    expect(allText(tree)).not.toContain(t("loadState.failedBody"));
    expect(allText(tree).join("|")).not.toContain("—");
    expect(nodes(tree).some(n => n.props.accessibilityLabel === t("loadState.countUnavailable"))).toBe(false);

    const ready = await renderMore({ drafts: async () => 4, risks: async () => 0 });
    expect(rowParts(ready.tree, draftsRow()).badgeText).toBe("◆ 4");
    expect(rowParts(ready.tree, risksRow()).badgeText).toBeNull();
    expect(banner(ready.tree)).toBeUndefined();
  });

  it("detects the old swallowed-error behavior (mutation: failures coerced to 0 counts)", async () => {
    const swallow: Mutate = code => {
      const next = code.replace("countsFromSettled(drafts, risks)",
        `({ draft: { kind: "ready", data: drafts.status === "fulfilled" ? drafts.value : 0 }, risk: { kind: "ready", data: risks.status === "fulfilled" ? risks.value : 0 }, showBanner: false })`);
      expect(next).not.toBe(code);
      return next;
    };
    const { tree } = await renderMore({ drafts: boom, risks: boom }, swallow);
    expect(bothFailedProblems(tree).length).toBeGreaterThan(0);
  });

  it("detects a badge that prints 0 for a failed count (mutation: badge text falls back to 0)", async () => {
    const zero: Mutate = code => {
      const next = code.replace("const view = badge ? badgeView(badge) : null;",
        `const view = badge ? { text: badge.kind === "ready" ? String(badge.data) : "0", labelKey: null } : null;`);
      expect(next).not.toBe(code);
      return next;
    };
    const { tree } = await renderMore({ drafts: boom, risks: boom }, zero);
    expect(bothFailedProblems(tree).length).toBeGreaterThan(0);
  });
});

// ── Workflow detail ───────────────────────────────────────────────────────────
const detailSource = declaration("app/workflows/[id].tsx", "WorkflowDetail");

async function renderDetail(getPipeline: () => Promise<unknown>, mutate: Mutate = c => c) {
  const h = harness();
  const get = vi.fn(getPipeline);
  const Screen = run(`${mutate(compile(detailSource))}\nWorkflowDetail;`, {
    ...h.hooks, useTheme: () => ({ colors }), useT: () => t,
    useRouter: () => ({ push: vi.fn() }), useNavigation: vi.fn(), Platform: { OS: "android" }, useRevealAboveKeyboard: () => ({ section: {} }),
    getAuthSessionSnapshot: () => ({ token: "tok" }), useLayoutEffect: vi.fn(), useMemo: (init: () => unknown) => init(),
    useAppStore: (sel: (s: unknown) => unknown) => sel({ token: "tok", aiConsentAt: null, setConsentSheetVisible: vi.fn() }),
    api: { getPipeline: get, pipelineCostEstimate: vi.fn(async () => null), triggerRun: vi.fn() },
    useRunCostConsent: () => ({ sheet: { offer: null } }),
    createSequence, detailFailure, detailView, showStaleNotice, getCompanyRunBlockKey,
    ApiError: class extends Error { constructor(public status: number) { super("api"); } },
    withOfflineFallback: vi.fn(), errorMessage: () => "", Haptics: {}, performance, setTimeout: () => 0,
    computerTargetEnabled: () => false, useComputerTarget: () => ({ active: false, reload: async () => {} }),
  }) as (props: { id: string }) => unknown;
  const draw = () => { h.begin(); const tree = Screen({ id: "p1" }); h.end(); return tree; };
  draw();
  h.effects.forEach(fn => fn());
  await flush();
  return { tree: draw(), draw, get, h };
}
const emptyState = (tree: unknown) => nodes(tree).find(n => n.type === "EmptyState");
const status = (code: number) => () => Promise.reject(Object.assign(new Error("x"), { status: code }));

describe("Workflow detail actual render: not found vs failed", () => {
  it("shows the not-found text and no retry on a 404, without crashing on a null pipeline", async () => {
    const { tree } = await renderDetail(status(404));
    const state = emptyState(tree)!;
    expect(state.props.title).toBe(t("workflows.notFound"));
    expect(state.props.actionLabel).toBeUndefined();
    expect(allText(tree)).not.toContain(t("loadState.failedTitle"));
  });

  it("shows the could-not-load message with a retry that reloads on any other error", async () => {
    for (const code of [500, 503]) {
      const { tree, get, draw } = await renderDetail(status(code));
      const state = emptyState(tree)!;
      expect(state.props.title).toBe(t("loadState.failedTitle"));
      expect(state.props.description).toBe(t("loadState.failedBody"));
      expect(state.props.actionLabel).toBe(t("common.retry"));
      expect(state.props.title).not.toBe(t("workflows.notFound"));
      const before = get.mock.calls.length;
      await (state.props.onAction as () => Promise<void>)();
      expect(get.mock.calls.length).toBe(before + 1);
      expect(draw()).toBeDefined();
    }
  });

  it("renders a network failure with no status as could-not-load rather than not found", async () => {
    const { tree } = await renderDetail(() => Promise.reject(new Error("offline")));
    expect(emptyState(tree)!.props.title).toBe(t("loadState.failedTitle"));
  });

  it("detects a failure mislabeled as not found (mutation: every error treated as 404)", async () => {
    const mislabel: Mutate = code => {
      const next = code.replace("detailFailure(e)", `({ failure: "notFound", clearPipeline: true })`);
      expect(next).not.toBe(code);
      return next;
    };
    const { tree } = await renderDetail(status(500), mislabel);
    const state = emptyState(tree)!;
    expect(state.props.title === t("loadState.failedTitle") && state.props.actionLabel === t("common.retry")).toBe(false);
  });
});
