import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";

vi.mock("react", () => ({ useEffect: vi.fn(), useState: vi.fn() }));
vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { api, ApiError, OfflineBlockedError, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";
import { SUPPORTED_LOCALES, setLocale, t, errorMessage } from "./i18n";
import * as protocol from "./companion";
import { companionMotion, companionMotionStatus, runMotion } from "./brandMotion";

type Node = { type: string; props: Record<string, any>; children: unknown[] };
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("type" in value) || !("children" in value)) return [];
  const node = value as Node;
  return [node, ...node.children.flatMap(nodes), ...Object.values(node.props).flatMap(nodes)];
}
const screens = {
  list: ["../app/companion/index.tsx", "CompanionListScreen"],
  companion: ["../app/companion/[id].tsx", "CompanionDetailScreen"],
  run: ["../app/runs/[id].tsx", "RunDetailScreen"],
} as const;
const compiled = Object.fromEntries(Object.entries(screens).map(([key, [path, name]]) => {
  const file = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = file.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
  if (!fn) throw Error(`Missing screen ${name}`);
  return [key, ts.transpileModule(fn.getText(file), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
  } }).outputText + `\n${name};`];
}));

// Execute the actual screen/event closures and real API adapter. Hooks and RN
// nodes are controlled; fetch is synthetic. This is not native render evidence.
function fixture(screen: keyof typeof screens) {
  const state: unknown[] = [], refs: Array<{ current: unknown }> = [];
  let slot = 0, ref = 0;
  let load!: () => Promise<void>;
  let pollEnabled = false;
  const alert = vi.fn(), notification = vi.fn();
  const render = runInNewContext(compiled[screen], {
    exports: {}, Fragment: "Fragment", LIVE: ["PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL"], POLL_INTERVAL_MS: 2500,
    element: (type: string, props: Node["props"] | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: new Proxy({}, { get: () => "#112233" }) }), useT: () => t,
    useLocalSearchParams: () => ({ id: "fixture-session", surface: "cli", status: "running" }),
    useRouter: () => ({ push: vi.fn() }),
    useAppStore: (select: (state: unknown) => unknown) => select({ token: "synthetic-token", aiConsentAt: "synthetic-consent", approvalsOnPhone: true }),
    useState: (initial: unknown) => {
      const current = slot++;
      if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
      return [state[current], (next: unknown) => { state[current] = typeof next === "function" ? next(state[current]) : next; }];
    },
    useRef: (initial: unknown) => refs[ref++] ??= { current: initial },
    useCallback: (fn: () => Promise<void>) => { if (slot > 0 && !load) load = fn; return fn; },
    useMemo: (fn: () => unknown) => fn(), useEffect: vi.fn(),
    useFocusPoll: (fn: () => Promise<void>, opts: { enabled: boolean }) => { load = fn; pollEnabled = opts.enabled; },
    api, ApiError, OfflineBlockedError, errorMessage, ...protocol,
    companionMotion, companionMotionStatus, runMotion,
    withOfflineFallback: async (action: () => Promise<unknown>) => ({ ran: true, result: await action() }),
    Haptics: { notificationAsync: notification, impactAsync: vi.fn(), NotificationFeedbackType: { Success: "success", Error: "error" }, ImpactFeedbackStyle: { Light: "light" } },
    Alert: { alert }, Platform: { OS: "ios" }, radii: {},
    ...Object.fromEntries(["DrawerHost", "View", "Text", "BackHeader", "ScrollView", "RefreshControl", "Skeleton", "EmptyState", "SessionRow",
      "KeyboardAvoidingView", "MeshBackground", "Pressable", "Icon", "StatusDot", "BrandMascot", "EventRow", "CompanionSteerComposer",
      "SteerComposer", "GlassCard", "TextInput", "Button", "StepNode", "ReportOutputRow", "BurnMeterCard"].map(name => [name, name])),
  }) as () => Node;
  const rerender = () => { slot = 0; ref = 0; return nodes(render()); };
  rerender();
  return { rerender, load: () => load(), alert, notification, pollEnabled: () => pollEnabled };
}
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  setOfflineModeAccessor(null); setAuthSessionAccessor(null);
  setLocale("en", { persist: false });
});
afterEach(() => { vi.unstubAllGlobals(); setLocale("en", { persist: false }); });
const event = (seq: number): protocol.SessionEvent => ({ sessionId: "fixture-session", seq, ts: "2026-10-16T00:00:00Z", type: "audit", summary: `event-${seq}` });
const run = { id: "fixture-session", status: "RUNNING", steps: [], approvals: [], pipeline: { name: "Synthetic run" } };

describe("mobile disconnect/reconnect source flows", () => {
  it("deduplicates repeated events inside a single reconnect page", () => {
    const original = [event(1)];
    expect(protocol.mergeSessionEvents(original, [event(1), event(2), event(2)]).map(e => e.seq)).toEqual([1, 2]);
    expect(original.map(e => e.seq)).toEqual([1]);
  });
  it.each(["list", "companion", "run"] as const)("%s: initial outage is an error with an explicit retry, then recovers", async screen => {
    const f = fixture(screen);
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await f.load();
    const error = f.rerender().find(n => n.type === "EmptyState");
    expect(error?.props.title).toBe(t("common.error"));
    expect(error?.props.description).toBe(t("common.networkError"));
    expect(error?.props.actionLabel).toBe(t("common.retry"));
    fetcher.mockResolvedValueOnce(ok(screen === "list" ? { sessions: [] } : screen === "companion" ? { events: [event(1)], lastSeq: 1, ended: false } : run));
    await error!.props.onAction();
    const recovered = f.rerender();
    expect(recovered.some(n => n.props.description === t("common.networkError"))).toBe(false);
    expect(recovered.find(n => n.type === "EmptyState")?.props.title).toBe(screen === "list" ? t("companion.emptyTitle") : screen === "run" ? t("runDetail.noSteps") : undefined);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["list", "companion", "run"] as const)("%s: outage retains last good content, announces the error, reconnect clears it", async screen => {
    const f = fixture(screen);
    const data = screen === "list" ? { sessions: [{ sessionId: "s1", surface: "cli", status: "running" }] }
      : screen === "companion" ? { events: [event(1)], lastSeq: 1, ended: false } : run;
    fetcher.mockResolvedValueOnce(ok(data)); await f.load();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect")); await f.load();
    const stale = f.rerender();
    expect(stale.some(n => n.type === "Text" && n.props.accessibilityRole === "alert" && n.children.includes(t("common.networkError")))).toBe(true);
    expect(stale.some(n => n.type === (screen === "list" ? "SessionRow" : screen === "companion" ? "EventRow" : "SteerComposer"))).toBe(true);
    fetcher.mockResolvedValueOnce(ok(data)); await f.load();
    expect(f.rerender().some(n => n.props.accessibilityRole === "alert")).toBe(false);
  });

  it("relay reconnect keeps cursor, deduplicates a retried page and stops when ended", async () => {
    const f = fixture("companion");
    fetcher.mockResolvedValueOnce(ok({ events: [event(1)], lastSeq: 1, ended: false })); await f.load();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect")); await f.load();
    fetcher.mockResolvedValueOnce(ok({ events: [event(1), event(2), event(2)], lastSeq: 2, ended: true })); await f.load();
    expect(fetcher.mock.calls.map(([url]) => String(url).split("after=")[1])).toEqual(["0", "1", "1"]);
    expect(f.rerender().filter(n => n.type === "EventRow").map(n => n.props.event.seq)).toEqual([1, 2]);
    expect(f.pollEnabled()).toBe(false);
  });

  it("a real run 404 retains the localized not-found reason", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: "raw-backend-detail" }) });
    await f.load();
    const error = f.rerender().find(n => n.type === "EmptyState");
    expect(error?.props.description).toBe(t("runDetail.notFound"));
    expect(error?.props.description).not.toContain("raw-backend-detail");
    expect(error?.props.actionLabel).toBe(t("common.retry"));
  });
});

describe("mobile failed commands give visible feedback", () => {
  it.each(SUPPORTED_LOCALES)("%s: failed kill is visible and never presents session-ended success", async locale => {
    setLocale(locale, { persist: false });
    const f = fixture("companion");
    const kill = f.rerender().find(n => n.type === "Pressable" && n.props.accessibilityLabel === t("companion.kill"))!;
    kill.props.onPress();
    const confirm = f.alert.mock.calls[0][2].find((button: { style: string }) => button.style === "destructive");
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await confirm.onPress();
    expect(f.alert).toHaveBeenLastCalledWith(t("common.error"), t("common.networkError"));
    expect(f.notification).not.toHaveBeenCalledWith("success");
    expect(f.rerender().find(n => n.type === "Pressable" && n.props.accessibilityLabel === t("companion.kill"))?.props.disabled).toBe(false);
  });

  it("failed answer keeps the user's text and offers a visible safe error", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok({ ...run, approvals: [{ id: "a1", type: "INPUT", status: "PENDING", description: "Synthetic question" }] }));
    await f.load();
    f.rerender().find(n => n.type === "TextInput")!.props.onChangeText("synthetic answer");
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await f.rerender().find(n => n.type === "Button" && n.children.includes(t("runDetail.sendAnswer")))!.props.onPress();
    expect(f.alert).toHaveBeenCalledExactlyOnceWith(t("common.error"), t("common.networkError"));
    expect(f.rerender().find(n => n.type === "TextInput")?.props.value).toBe("synthetic answer");
    expect(f.notification).not.toHaveBeenCalledWith("success");
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ decision: "APPROVED", note: "synthetic answer" });
  });
});
