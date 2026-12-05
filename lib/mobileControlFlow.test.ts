import { readFileSync } from "node:fs";
import { URL } from "node:url";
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
import * as relayChat from "./relayChat";
import { companionMotion, companionMotionStatus, runMotion } from "./brandMotion";
import { isLiveRunStatus, isStoppableRunStatus, runStatusLabelKey } from "./runStatus";
import { currency } from "./format";

type Node = { type: string; props: Record<string, any>; children: unknown[] };
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("type" in value) || !("children" in value)) return [];
  const node = value as Node;
  return [node, ...node.children.flatMap(nodes), ...Object.values(node.props).flatMap(nodes)];
}
const screens = {
  list: ["../app/companion/index.tsx", "CompanionListBody"],
  companion: ["../app/companion/[id].tsx", "CompanionDetailBody"],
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
function fixture(screen: keyof typeof screens, opts: { consent?: string | null } = {}) {
  if (screen === "companion") vi.spyOn(api, "listRelaySessions").mockResolvedValue({ sessions: [{ sessionId: "fixture-session", surface: "cli", status: "active", createdAt: "2026-10-16T00:00:00Z" }] });
  const currentScope = { current: "scope-A" };
  const state: unknown[] = [], refs: Array<{ current: unknown }> = [];
  let slot = 0, ref = 0;
  let load!: () => Promise<void>;
  let pollEnabled = false;
  const alert = vi.fn(), notification = vi.fn();
  const session = { generation: 1, token: "synthetic-token" as string | null, userId: "synthetic-user", tenantId: "synthetic-tenant" };
  const render = runInNewContext(compiled[screen], {
    exports: {}, Fragment: "Fragment", LIVE: ["PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL"], STOPPABLE: ["RUNNING", "PAUSED", "WAITING_APPROVAL"], POLL_INTERVAL_MS: 2500,
    element: (type: string, props: Node["props"] | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: new Proxy({}, { get: () => "#112233" }) }), useT: () => t,
    useLocalSearchParams: () => ({ id: "fixture-session", surface: "cli", status: "running" }),
    useRouter: () => ({ push: vi.fn() }),
    useAppStore: (select: (state: unknown) => unknown) => select({ token: "synthetic-token", aiConsentAt: opts.consent === undefined ? "synthetic-consent" : opts.consent, approvalsOnPhone: true }),
    getAuthSessionSnapshot: () => ({ ...session }),
    isAuthSessionCurrent: (snapshot: typeof session) => snapshot.generation === session.generation && snapshot.token === session.token,
    useState: (initial: unknown) => {
      const current = slot++;
      if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
      return [state[current], (next: unknown) => { state[current] = typeof next === "function" ? next(state[current]) : next; }];
    },
    useRef: (initial: unknown) => refs[ref++] ??= { current: initial },
    useCallback: (fn: () => Promise<void>) => { if (slot > 0 && !load) load = fn; return fn; },
    useMemo: (fn: () => unknown) => fn(), useEffect: vi.fn(),
    useFocusPoll: (fn: () => Promise<void>, opts: { enabled: boolean }) => { load = fn; pollEnabled = opts.enabled; },
    api, ApiError, OfflineBlockedError, errorMessage, ...protocol, ...relayChat,
    companionMotion, companionMotionStatus, runMotion, currency,
    isLiveRunStatus, isStoppableRunStatus, runStatusLabelKey,
    withOfflineFallback: async (action: () => Promise<unknown>) => ({ ran: true, result: await action() }),
    Haptics: { notificationAsync: notification, impactAsync: vi.fn(), NotificationFeedbackType: { Success: "success", Error: "error" }, ImpactFeedbackStyle: { Light: "light" } },
    Alert: { alert }, Platform: { OS: "ios" }, radii: {},
    ...Object.fromEntries(["DrawerHost", "View", "Text", "BackHeader", "ScrollView", "RefreshControl", "Skeleton", "EmptyState", "SessionRow",
      "KeyboardAvoidingView", "MeshBackground", "Pressable", "Icon", "StatusDot", "BrandMascot", "EventRow", "CompanionSteerComposer",
      "SteerComposer", "GlassCard", "TextInput", "Button", "StepNode", "ReportOutputRow", "BurnMeterCard"].map(name => [name, name])),
  }) as () => Node;
  const rerender = () => { slot = 0; ref = 0; return nodes((render as any)({ sessionId: "fixture-session", scope: "scope-A", currentScope })); };
  rerender();
  return { rerender, load: () => load().catch(() => {}), alert, notification, session, pollEnabled: () => pollEnabled, currentScope };
}
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  setOfflineModeAccessor(null); setAuthSessionAccessor(null);
  setLocale("en", { persist: false });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setLocale("en", { persist: false }); });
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
    for (let tick = 0; tick < 20; tick++) await Promise.resolve();
    const recovered = f.rerender();
    expect(recovered.some(n => n.props.description === t("common.networkError"))).toBe(false);
    expect(recovered.find(n => n.type === "EmptyState")?.props.title).toBe(screen === "list" ? t("companion.emptyTitle") : screen === "run" ? t("runDetail.noSteps") : undefined);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(["list", "companion", "run"] as const)("%s: outage retains last good content, announces the error, reconnect clears it", async screen => {
    const f = fixture(screen);
    const data = screen === "list" ? { sessions: [{ sessionId: "s1", surface: "cli", status: "active" }] }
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
  it.each(SUPPORTED_LOCALES)("%s: relay acceptance and unknown outcome use distinct feedback tones", locale => {
    setLocale(locale, { persist: false });
    const file = ts.createSourceFile("companion.tsx", readFileSync(new URL("../app/companion/[id].tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const fn = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "CompanionSteerComposer")!;
    const code = ts.transpileModule(fn.getText(file), { compilerOptions: {
      target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element",
    } }).outputText;
    const composer = runInNewContext(`${code}\nCompanionSteerComposer;`, {
      useTheme: () => ({ colors: { success: "success-tone", danger: "error-tone" } }), useT: () => t,
      element: (type: string, props: Node["props"], ...children: unknown[]) => ({ type, props, children }),
      ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "Icon", "LinearGradient"].map(name => [name, name])),
    });
    for (const [key, tone] of [["companion.commandRequested", "success-tone"], ["companion.commandUnknown", "error-tone"]]) {
      const feedback = t(key!);
      const tree = composer({ value: "", onChange: vi.fn(), onSend: vi.fn(), busy: false, feedback });
      expect(nodes(tree).find(node => node.type === "Text" && node.children.includes(feedback))?.props.style.color).toBe(tone);
    }
  });

  it.each(SUPPORTED_LOCALES)("%s: failed kill is visible and never presents session-ended success", async locale => {
    setLocale(locale, { persist: false });
    const f = fixture("companion");
    fetcher.mockResolvedValueOnce(ok({ events: [], lastSeq: 0, ended: false }));
    await f.load();
    const kill = f.rerender().find(n => n.type === "Pressable" && n.props.accessibilityLabel === t("companion.kill"))!;
    kill.props.onPress();
    const confirm = f.alert.mock.calls[0][2].find((button: { style: string }) => button.style === "destructive");
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await confirm.onPress();
    expect(f.alert).toHaveBeenLastCalledWith(t("common.error"), t("companion.commandUnknown"));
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

describe("server-run stop source flow", () => {
  const stopButton = (f: ReturnType<typeof fixture>) => f.rerender().find(n => n.type === "Button" && n.children.includes(t("runDetail.stop")));
  const confirmation = (f: ReturnType<typeof fixture>) => f.alert.mock.calls.at(-1)![2].find((button: { style: string }) => button.style === "destructive");

  it.each(["RUNNING", "PAUSED", "WAITING_APPROVAL"])("%s: explicit confirm stops the run even without AI consent", async status => {
    const f = fixture("run", { consent: null });
    fetcher.mockResolvedValueOnce(ok({ ...run, status })); await f.load();
    stopButton(f)!.props.onPress();
    expect(fetcher).toHaveBeenCalledTimes(1); // Opening confirmation never writes.
    fetcher.mockResolvedValueOnce(ok({ success: true, status: "CANCELLED" }));
    await confirmation(f).onPress();
    expect(String(fetcher.mock.calls[1][0])).toMatch(/\/runs\/fixture-session\/stop$/);
    expect(fetcher.mock.calls[1][1].method).toBe("POST");
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({});
    expect(stopButton(f)).toBeUndefined();
    expect(f.rerender().some(n => n.type === "SteerComposer")).toBe(false);
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
  });

  it.each(["PENDING", "COMPLETED", "FAILED", "CANCELLED", "STOPPED"])("%s offers no unsupported stop action", async status => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok({ ...run, status })); await f.load();
    expect(stopButton(f)).toBeUndefined();
  });

  it("cancel or an expired auth confirmation cannot dispatch a stop", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    const cancel = f.alert.mock.calls[0][2].find((button: { style: string }) => button.style === "cancel");
    expect(cancel.onPress).toBeUndefined();
    f.session.generation++; f.session.token = null;
    await confirmation(f).onPress();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(f.notification).not.toHaveBeenCalled();
  });

  it("same-frame confirmations dispatch only one stop", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    let complete!: (value: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const press = confirmation(f).onPress;
    const first = press(), second = press();
    expect(fetcher).toHaveBeenCalledTimes(2);
    complete(ok({ success: true, status: "CANCELLED" }));
    await Promise.all([first, second]);
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
  });

  it("failed stop preserves progress, displays a safe error, and permits retry", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await confirmation(f).onPress();
    expect(f.alert).toHaveBeenLastCalledWith(t("common.error"), t("common.networkError"));
    expect(f.notification).not.toHaveBeenCalledWith("success");
    expect(stopButton(f)?.props.loading).toBe(false);
    expect(f.rerender().some(n => n.type === "SteerComposer")).toBe(true);
  });

  it("an older poll cannot resurrect running controls after confirmed stop", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    let complete!: (value: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const stalePoll = f.load();
    stopButton(f)!.props.onPress();
    fetcher.mockResolvedValueOnce(ok({ success: true, status: "CANCELLED" }));
    await confirmation(f).onPress();
    complete(ok(run)); await stalePoll;
    expect(stopButton(f)).toBeUndefined();
    expect(f.rerender().some(n => n.type === "SteerComposer")).toBe(false);
  });

  it("stopping WAITING_APPROVAL hides pending input and rejects stale answer/steer callbacks", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok({ ...run, status: "WAITING_APPROVAL", approvals: [{ id: "a1", type: "INPUT", status: "PENDING", description: "Synthetic question" }] }));
    await f.load();
    f.rerender().find(n => n.type === "TextInput")!.props.onChangeText("old answer");
    f.rerender().find(n => n.type === "SteerComposer")!.props.onChange("old guidance");
    const staleAnswer = f.rerender().find(n => n.type === "Button" && n.children.includes(t("runDetail.sendAnswer")))!.props.onPress;
    const staleSteer = f.rerender().find(n => n.type === "SteerComposer")!.props.onSend;
    stopButton(f)!.props.onPress();
    fetcher.mockResolvedValueOnce(ok({ success: true, status: "CANCELLED" })); await confirmation(f).onPress();
    expect(f.rerender().some(n => n.type === "TextInput" || n.type === "Button" && n.children.includes(t("runDetail.sendAnswer")))).toBe(false);
    await staleAnswer(); await staleSteer();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("a late stop acknowledgement cannot celebrate after auth ownership changes", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    let complete!: (value: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const pending = confirmation(f).onPress();
    f.session.generation++; f.session.token = null;
    complete(ok({ success: true, status: "CANCELLED" })); await pending;
    expect(f.notification).not.toHaveBeenCalled();
    expect(stopButton(f)).toBeDefined();
  });
});


describe("retired Companion callbacks", () => {
  it("a delayed old list cannot publish rows after scope changes", async () => {
    const f = fixture("list");
    let resolve!: (value: unknown) => void;
    fetcher.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const pending = f.load();
    f.currentScope.current = "scope-B";
    resolve(ok({ sessions: [{ sessionId: "private-A", label: "private-A", surface: "cli", status: "active" }] }));
    await pending;
    expect(f.rerender().some(node => node.type === "SessionRow")).toBe(false);
    expect(f.rerender().some(node => node.type === "Skeleton")).toBe(true);
  });

  it("a delayed old poll cannot publish events, metadata, error or completion after scope changes", async () => {
    const f = fixture("companion");
    let resolve!: (value: unknown) => void;
    fetcher.mockReturnValueOnce(new Promise(done => { resolve = done; }));
    const poll = f.load();
    f.currentScope.current = "scope-B";
    resolve(ok({ events: [event(1)], lastSeq: 1, ended: false }));
    await poll;
    const tree = f.rerender();
    expect(tree.filter(node => node.type === "EventRow")).toHaveLength(0);
    expect(tree.some(node => node.type === "Skeleton")).toBe(true);
    expect(f.notification).not.toHaveBeenCalled();
  });

  it("a retired failed poll cannot publish a new owner's error or finish loading", async () => {
    const f = fixture("companion");
    let reject!: (error: unknown) => void;
    fetcher.mockReturnValueOnce(new Promise((_done, fail) => { reject = fail; }));
    const pending = f.load();
    f.currentScope.current = "scope-B";
    reject(new TypeError("retired connection"));
    await pending;
    expect(f.rerender().some(node => node.props.accessibilityRole === "alert")).toBe(false);
    expect(f.rerender().some(node => node.type === "Skeleton")).toBe(true);
  });

  it("an old kill confirmation cannot dispatch after owner/resource changes", async () => {
    const f = fixture("companion");
    fetcher.mockResolvedValueOnce(ok({ events: [event(1)], lastSeq: 1, ended: false })); await f.load();
    f.rerender().find(node => node.type === "Pressable" && node.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
    const confirm = f.alert.mock.calls.at(-1)![2].find((button: { style: string }) => button.style === "destructive");
    f.currentScope.current = "scope-B";
    await confirm.onPress();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(f.notification).not.toHaveBeenCalled();
  });

  it("a terminal 404 invalidates an open confirmation and a successful manual read can recover", async () => {
    const f = fixture("companion");
    fetcher.mockResolvedValueOnce(ok({ events: [event(1)], lastSeq: 1, ended: false })); await f.load();
    f.rerender().find(node => node.type === "Pressable" && node.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
    const confirm = f.alert.mock.calls.at(-1)![2].find((button: { style: string }) => button.style === "destructive");
    fetcher.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: "gone" }) }); await f.load();
    await confirm.onPress();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(f.rerender().some(node => node.type === "EventRow")).toBe(false);
    expect(f.pollEnabled()).toBe(false);
    fetcher.mockResolvedValueOnce(ok({ events: [event(2)], lastSeq: 2, ended: false })); await f.load();
    expect(String(fetcher.mock.calls[2][0])).toContain("after=0");
    expect(f.rerender().filter(node => node.type === "EventRow").map(node => node.props.event.seq)).toEqual([2]);
    expect(f.pollEnabled()).toBe(true);
  });

  it("relay command acceptance never fabricates a local stopped result", async () => {
    const f = fixture("companion");
    fetcher.mockResolvedValueOnce(ok({ events: [event(1)], lastSeq: 1, ended: false })); await f.load();
    f.rerender().find(node => node.type === "Pressable" && node.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
    const confirm = f.alert.mock.calls.at(-1)![2].find((button: { style: string }) => button.style === "destructive");
    fetcher.mockResolvedValueOnce({ ok: true, status: 202, json: async () => ({ success: true }) });
    await confirm.onPress();
    expect(f.rerender().find(node => node.type === "CompanionSteerComposer")?.props.feedback).toBe(t("companion.commandRequested"));
    expect(f.pollEnabled()).toBe(true);
    expect(f.rerender().find(node => node.type === "Pressable" && node.props.accessibilityLabel === t("companion.kill"))?.props.disabled).toBe(false);
  });
});
