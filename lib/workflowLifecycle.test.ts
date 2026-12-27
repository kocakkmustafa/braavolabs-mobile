import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { SUPPORTED_LOCALES, setLocale, t, errorMessage, type Locale } from "./i18n";
import { api as realApi, ApiError, OfflineBlockedError, setApiRefreshHook } from "./api";
import { withOfflineFallback } from "./offlineFallback";
import { getCompanyRunBlockKey } from "./companyLifecycle";
import { acknowledgedRunId, launchBlockKey, parseBudgetInput } from "./templateLaunch";
import { createSequence, detailFailure, detailView, showStaleNotice } from "./loadState";
import { knownRefusal } from "./refusal";
import { consentUnsupportedText } from "./runCostConsentCopy";

const native = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock("react-native", () => ({ Alert: { alert: native.alert }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));

const raw = readFileSync(new URL("../app/workflows/[id].tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("workflow.tsx", raw, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const detail = source.statements.find((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === "WorkflowDetail");
if (!detail) throw Error("WorkflowDetail source missing");
const compiled = ts.transpileModule(detail.getText(source), { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
} }).outputText;
type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
function elements(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("type" in value)) return [];
  const node = value as Node;
  return [node, ...node.children.flatMap(elements)];
}

// Actual screen JSX/closures; controlled hooks and inert native nodes. No native
// mount, network, cost estimator, consent sheet or account action is executed.
function fixture(status: unknown, opts: { locale?: Locale; consent?: string | null; enabled?: boolean; missingCompany?: boolean; running?: boolean } = {}) {
  setLocale(opts.locale ?? "en", { persist: false });
  const pipeline = { id: "p", companyId: "company", name: "Customer workflow اسم", description: null, enabled: opts.enabled ?? false,
    company: opts.missingCompany ? undefined : { status }, steps: [{ name: "Customer step", description: "User content unchanged" }] };
  const state: unknown[] = [pipeline, true, false, opts.running ?? false, null, true, null];
  let index = 0, refIndex = 0;
  const refs: { current: unknown }[] = [];
  let cleanup: (() => void) | undefined;
  let memo: { deps: unknown[]; value: unknown } | undefined;
  const session = { token: "fixture-token" as string | null, generation: 1, tenantId: "tenant", userId: "person" };
  const screen = { focused: true, blur: () => {} };
  const navigation = {
    isFocused: () => screen.focused,
    addListener: (name: string, listener: () => void) => {
      if (name === "blur") screen.blur = listener;
      return () => { screen.blur = () => {}; };
    },
  };
  const consent = vi.fn();
  const store = { aiConsentAt: opts.consent === undefined ? "recorded" : opts.consent, setConsentSheetVisible: consent };
  const getState = () => ({ ...store, token: session.token });
  native.alert.mockReset();
  const push = vi.fn();
  const notification = vi.fn();
  const api = { getPipeline: vi.fn(async () => pipeline), pipelineCostEstimate: vi.fn(), triggerRun: vi.fn(async (..._args: Parameters<typeof realApi.triggerRun>) => ({ id: "r" })) };
  const fallback = vi.fn(withOfflineFallback<unknown>);
  const render = runInNewContext(`${compiled}\nWorkflowDetail;`, {
    exports: {}, performance, Platform: { OS: "android" }, useRevealAboveKeyboard: () => ({ section: {} }), setTimeout: vi.fn(), Fragment: "Fragment", RUN_COST_CONSENT_PHONE: false, RunCostConsentSheet: "RunCostConsentSheet", LaunchBudgetField: "LaunchBudgetField", parseBudgetInput,
    ComputerTargetSection: "ComputerTargetSection", computerTargetEnabled: () => false, isComputerTask: () => false, useComputerTarget: () => ({ active: false, reload: async () => {} }),
    // Flag OFF here; the approval itself runs with the real hook in lib/runCostConsentScreens.ui.test.ts.
    useRunCostConsent: () => ({ askCost: async () => false, sheet: { offer: null } }), consentUnsupportedText, knownRefusal, ApiError, getCompanyRunBlockKey, acknowledgedRunId, launchBlockKey, createSequence, detailFailure, detailView, showStaleNotice,
    useRef: (v: unknown) => refs[refIndex++] ??= { current: v },
    useNavigation: () => navigation,
    useMemo: (factory: () => unknown, deps: unknown[]) => {
      if (!memo || deps.some((dep, i) => dep !== memo!.deps[i])) memo = { deps, value: factory() };
      return memo.value;
    },
    useLayoutEffect: (effect: () => () => void) => { cleanup?.(); cleanup = effect(); },
    getAuthSessionSnapshot: () => ({ ...session }),
    isAuthSessionCurrent: (owner: typeof session) => !!session.token && owner.tenantId === session.tenantId &&
      owner.generation === session.generation && owner.userId === session.userId,
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: {} }), useT: () => t,
    useLocalSearchParams: () => ({ id: "p" }), useRouter: () => ({ push }),
    useAppStore: Object.assign((selector: (s: unknown) => unknown) => selector(getState()), { getState }),
    useState: (initial: unknown) => { const slot = index++;
      if (!(slot in state)) state[slot] = typeof initial === "function" ? initial() : initial;
      return [state[slot], (value: unknown) => { state[slot] = typeof value === "function" ? value(state[slot]) : value; }]; },
    useCallback: (callback: unknown) => callback, useEffect: vi.fn(),
    api, withOfflineFallback: fallback, errorMessage,
    Haptics: { notificationAsync: notification, NotificationFeedbackType: { Success: "success", Error: "error" } },
    ...Object.fromEntries(["View", "Text", "ScrollView", "KeyboardAvoidingView", "RefreshControl", "MeshBackground", "BackHeader", "Skeleton", "EmptyState", "GlassCard", "Icon", "StatusPill", "CostEstimateRow", "DigestCard", "Button", "SectionHead", "PipelineStep"].map(name => [name, name])),
  }) as (props: { id: string }) => Node;
  const rerender = () => { index = 0; refIndex = 0; return elements(render({ id: "p" })); };
  const nodes = rerender();
  const button = nodes.find(n => n.type === "Button")!;
  return { pipeline, state, api, consent, push, notification, fallback, nodes, button, rerender, session, screen, store,
    unmount: () => cleanup?.(),
    press: () => (button.props.onPress as () => Promise<void>)() };
}

const denied = [
  ["PAUSED", "workflowDetail.companyPaused"], ["ARCHIVED", "workflowDetail.companyArchived"],
  [undefined, "workflowDetail.companyUnavailable"], [null, "workflowDetail.companyUnavailable"],
  ["UNKNOWN", "workflowDetail.companyUnavailable"], ["__proto__", "workflowDetail.companyUnavailable"],
  ["constructor", "workflowDetail.companyUnavailable"], ["active", "workflowDetail.companyUnavailable"],
  [0, "workflowDetail.companyUnavailable"], [{}, "workflowDetail.companyUnavailable"],
] as const;

describe("manual workflow lifecycle guards", () => {
  it.each(["blur", "withdrawal", "renewal", "unchanged"])("checks the current visit and consent before a 401 replay after %s", async change => {
    const f = fixture("ACTIVE");
    f.api.triggerRun.mockImplementationOnce(realApi.triggerRun);
    const request = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ id: "r" }) });
    vi.stubGlobal("fetch", request);
    setApiRefreshHook(async () => {
      if (change === "blur") f.screen.blur(); // Back on the same screen before refresh finishes.
      if (change === "withdrawal") f.store.aiConsentAt = null;
      if (change === "renewal") f.store.aiConsentAt = "renewed";
      f.session.token = "rotated";
      return "rotated";
    });
    try {
      await f.press();
      expect(f.session.token).toBe("rotated");
      expect(request).toHaveBeenCalledTimes(change === "unchanged" ? 2 : 1);
      if (change === "unchanged") {
        expect(request.mock.calls[1][1]).not.toHaveProperty("canReplayAfterRefresh");
        expect(request.mock.calls[1][1].headers.Authorization).toBe("Bearer rotated");
        expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/r");
      } else {
        expect(f.push).not.toHaveBeenCalled();
        expect(f.notification).not.toHaveBeenCalled();
      }
    } finally {
      setApiRefreshHook(null);
      vi.unstubAllGlobals();
    }
  });

  it("resets detail state for a new workflow or owner, but preserves a token refresh", () => {
    const route = source.statements.find((n): n is ts.FunctionDeclaration => ts.isFunctionDeclaration(n) && n.name?.text === "WorkflowDetailRoute");
    if (!route) throw Error("WorkflowDetailRoute source missing");
    const code = ts.transpileModule(route.getText(source), { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element",
    } }).outputText;
    const params = { id: "p" };
    const account = { token: "fixture", tenantId: "tenant", user: { id: "person" }, sessionGeneration: 1 };
    const render = runInNewContext(code + "\nWorkflowDetailRoute;", {
      exports: {}, WorkflowDetail: "body", useLocalSearchParams: () => params,
      useAppStore: (selector: (s: typeof account) => unknown) => selector(account),
      element: (_type: string, props: Node["props"]) => props,
    });
    const original = render();
    account.token = "rotated";
    expect(render().key).toBe(original.key);
    params.id = "q";
    const next = render();
    expect(next.id).toBe("q");
    expect(next.key).not.toBe(original.key);
    account.tenantId = "other";
    const switched = render();
    expect(switched.key).not.toBe(next.key);
    account.sessionGeneration++;
    expect(render().key).not.toBe(switched.key);
  });
  it("lets the first tap on a button through while the keyboard is open", () => {
    expect(fixture("ACTIVE").nodes.find(n => n.type === "ScrollView")!.props.keyboardShouldPersistTaps).toBe("handled");
  });
  it.each(denied)("%j is explicitly blocked by %s", (status, key) => expect(getCompanyRunBlockKey(status)).toBe(key));
  it.each(["ACTIVE", "DRAFT"])("%s remains eligible without inventing a preview ban", status => expect(getCompanyRunBlockKey(status)).toBeNull());

  it.each(SUPPORTED_LOCALES)("%s denies stopped/unknown workspaces before consent and every action", async locale => {
    for (const [status, key] of denied) {
      const f = fixture(status, { locale, consent: null });
      expect(f.button.props.disabled).toBe(true);
      expect(f.button.props.accessibilityHint).toBe(t(key));
      expect(f.nodes.some(n => n.type === "Text" && n.children.join("") === t(key))).toBe(true);
      expect(t(key)).not.toBe(key);
      await f.press(); // Direct handler call must be safe, even bypassing Button.
      expect(f.consent).not.toHaveBeenCalled();
      expect(f.fallback).not.toHaveBeenCalled();
      expect(f.api.triggerRun).not.toHaveBeenCalled();
      expect(f.api.pipelineCostEstimate).not.toHaveBeenCalled();
      expect(f.push).not.toHaveBeenCalled();
      expect(f.notification).not.toHaveBeenCalledWith("success");
    }
  });

  it("a missing company is unavailable, not paused", async () => {
    const f = fixture("ACTIVE", { missingCompany: true });
    expect(f.button.props.disabled).toBe(true);
    expect(f.button.props.accessibilityHint).toBe(t("workflowDetail.companyUnavailable"));
    await f.press();
    expect(f.api.triggerRun).not.toHaveBeenCalled();
  });

  it.each(["ACTIVE", "DRAFT"])("%s and enabled=false preserve manual run and consent behavior", async status => {
    const noConsent = fixture(status, { consent: null, enabled: false });
    expect(noConsent.button.props.disabled).not.toBe(true);
    await noConsent.press();
    expect(noConsent.consent).toHaveBeenCalledExactlyOnceWith(true);
    expect(noConsent.fallback).not.toHaveBeenCalled();
    for (const enabled of [false, true]) {
      const f = fixture(status, { enabled });
      await f.press();
      expect(f.api.triggerRun).toHaveBeenCalledExactlyOnceWith("fixture-token", "p", undefined, { canReplayAfterRefresh: expect.any(Function) });
      expect(f.fallback).toHaveBeenCalledTimes(1);
      expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/r");
      expect(f.state[3]).toBe(false);
      expect(f.nodes.find(n => n.type === "PipelineStep")?.props.step).toEqual({ name: "Customer step", description: "User content unchanged" });
    }
  });

  it("an already-running handler does not submit again", async () => {
    const f = fixture("ACTIVE", { running: true });
    await f.press();
    expect(f.fallback).not.toHaveBeenCalled();
    expect(f.api.triggerRun).not.toHaveBeenCalled();
  });

  it("locks before the first await across a same-frame double tap and a rerender", async () => {
    const f = fixture("ACTIVE");
    let finish!: (value: typeof f.pipeline) => void;
    f.api.getPipeline.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = f.press();
    await f.press();
    f.rerender();
    await f.press();
    expect(f.api.getPipeline).toHaveBeenCalledTimes(1);
    expect(f.api.triggerRun).not.toHaveBeenCalled();
    finish(f.pipeline);
    await pending;
    expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
    expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/r");
  });

  it.each(["paused", "missing", "company", "workflow", "consent", "tenant", "session", "blur", "unmount"])(
    "revalidates %s on the real cloud retry before dispatch", async change => {
      const f = fixture("ACTIVE");
      f.api.triggerRun.mockRejectedValueOnce(new OfflineBlockedError("/pipelines/p/run"));
      native.alert.mockImplementationOnce((_title, _body, buttons) => {
        if (change === "paused") f.api.getPipeline.mockResolvedValueOnce({ ...f.pipeline, company: { status: "PAUSED" } });
        if (change === "missing") f.api.getPipeline.mockRejectedValueOnce(new ApiError(404, "synthetic"));
        if (change === "company") f.api.getPipeline.mockResolvedValueOnce({ ...f.pipeline, companyId: "other" });
        if (change === "workflow") f.api.getPipeline.mockResolvedValueOnce({ ...f.pipeline, id: "q" });
        if (change === "consent") f.store.aiConsentAt = null;
        if (change === "tenant") f.session.tenantId = "other";
        if (change === "session") f.session.generation++;
        // A blur and return may happen before a new render commits.
        if (change === "blur") f.screen.blur();
        if (change === "unmount") f.unmount();
        buttons[1].onPress();
      });
      await f.press();
      expect(native.alert).toHaveBeenCalledTimes(1);
      expect(f.api.triggerRun).toHaveBeenCalledTimes(1); // Locally blocked before any dispatch.
      expect(f.push).not.toHaveBeenCalled();
      expect(f.notification).not.toHaveBeenCalledWith("success");
      if (change === "paused") expect(f.state[4]).toBe(t("workflowDetail.companyPaused"));
    },
  );

  it("rechecks eligibility after the offline prompt and honors token rotation", async () => {
    const f = fixture("ACTIVE");
    f.api.triggerRun.mockRejectedValueOnce(new OfflineBlockedError("/pipelines/p/run"));
    native.alert.mockImplementationOnce((_title, _body, buttons) => {
      f.session.token = "rotated";
      f.rerender();
      buttons[1].onPress();
    });
    await f.press();
    expect(f.api.getPipeline.mock.calls).toEqual([["fixture-token", "p"], ["rotated", "p"]]);
    expect(f.api.triggerRun).toHaveBeenLastCalledWith("rotated", "p", undefined, { forceCloud: true, canReplayAfterRefresh: expect.any(Function) });
    expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/r");
  });

  it.each(["consent", "session", "hidden", "unmount", "removed"])("checks %s again after the detail read", async change => {
    const f = fixture("ACTIVE");
    f.api.getPipeline.mockImplementationOnce(async () => {
      if (change === "consent") f.store.aiConsentAt = null;
      if (change === "session") f.session.generation++;
      if (change === "hidden") { f.screen.focused = false; f.rerender(); }
      if (change === "unmount") f.unmount();
      if (change === "removed") { f.state[0] = null; f.rerender(); }
      return f.pipeline;
    });
    await f.press();
    expect(f.api.triggerRun).not.toHaveBeenCalled();
    expect(f.notification).not.toHaveBeenCalled();
    expect(f.push).not.toHaveBeenCalled();
  });

  it.each(["unmount", "tenant", "blur", "failure", "offline"])("retires late results on %s", async change => {
    const f = fixture("ACTIVE");
    native.alert.mockImplementationOnce((_title, _body, buttons) => buttons[0].onPress());
    f.api.triggerRun.mockImplementationOnce(async () => {
      if (change === "tenant") f.session.tenantId = "other";
      else if (change === "blur") { f.screen.focused = false; f.rerender(); }
      else f.unmount();
      if (change === "failure") throw new ApiError(409, "synthetic");
      if (change === "offline") throw new OfflineBlockedError("/pipelines/p/run");
      return { id: "late" };
    });
    await f.press();
    expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
    expect(f.push).not.toHaveBeenCalled();
    expect(native.alert).not.toHaveBeenCalled();
    expect(f.notification).not.toHaveBeenCalled();
    expect(f.state[4]).toBeNull();
  });

  it.each(SUPPORTED_LOCALES)("%s presents a server lifecycle conflict without false success or backend text", async locale => {
    const f = fixture("ACTIVE", { locale });
    f.api.triggerRun.mockRejectedValueOnce(new ApiError(409, "SENSITIVE_BACKEND_DIAGNOSTIC"));
    await f.press();
    expect(f.state[4]).toBe(t("workflowDetail.companyConflict"));
    expect(t("workflowDetail.companyConflict")).not.toBe("workflowDetail.companyConflict");
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("error");
    expect(f.push).not.toHaveBeenCalled();
    expect(f.state[3]).toBe(false);
    expect(f.rerender().filter(n => n.type === "Icon").some(n => n.props.name === "check_circle")).toBe(false);
  });

  it("preserves the existing localized failure fallback for other errors", async () => {
    const f = fixture("ACTIVE");
    f.api.triggerRun.mockRejectedValueOnce(new ApiError(500, "raw-server-secret"));
    await f.press();
    expect(f.state[4]).toBe(errorMessage(new ApiError(500, "ignored")));
    expect(f.push).not.toHaveBeenCalled();
  });

  it("refuses empty and unsafe run acknowledgements without retrying the POST", async () => {
    for (const result of [undefined, null, {}, { id: null }, { id: 1 }, { id: "" }, { id: " " },
      { id: "../x" }, { id: "a/b" }, { id: "p?x" }, { id: "p#x" }, { id: "x\n" }, { id: "x".repeat(65) },
      { id: "r", companyId: "other" }, { id: "r", pipelineId: "other" }, { id: "r", pipelineId: null }]) {
      const f = fixture("ACTIVE");
      f.api.triggerRun.mockResolvedValueOnce(result as never);
      await f.press();
      expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
      expect(f.push).not.toHaveBeenCalled();
      expect(f.notification).toHaveBeenCalledExactlyOnceWith("error");
      expect(f.state[4]).toBe(t("workflowDetail.runFailed"));
      expect(f.state[3]).toBe(false);
    }
    const valid = fixture("ACTIVE");
    const id = "Run_-" + "a".repeat(59);
    valid.api.triggerRun.mockResolvedValueOnce({ id, pipelineId: "p", companyId: "company" } as never);
    await valid.press();
    expect(valid.push).toHaveBeenCalledExactlyOnceWith("/runs/" + id);
  });

  it("retains explicit one-action cloud options and cancel-without-success", async () => {
    const f = fixture("ACTIVE");
    f.fallback.mockImplementationOnce(async action => ({ ran: true, result: await action({ forceCloud: true }) }));
    await f.press();
    expect(f.api.triggerRun).toHaveBeenCalledExactlyOnceWith("fixture-token", "p", undefined, { forceCloud: true, canReplayAfterRefresh: expect.any(Function) });
    const cancelled = fixture("DRAFT");
    cancelled.fallback.mockResolvedValueOnce({ ran: false } as never);
    await cancelled.press();
    expect(cancelled.api.triggerRun).not.toHaveBeenCalled();
    expect(cancelled.push).not.toHaveBeenCalled();
    expect(cancelled.notification).not.toHaveBeenCalled();
    expect(cancelled.state[3]).toBe(false);
  });
});

it("SOH-09: the digest card gets the start of the read on the monotonic clock its save order uses", async () => {
  const f = fixture("ACTIVE");
  const refresh = f.nodes.find(n => n.type === "ScrollView")!.props.refreshControl as Node;
  const before = performance.now();
  await (refresh.props.onRefresh as () => Promise<void>)();
  const at = f.rerender().find(n => n.type === "DigestCard")!.props.readStartedAt as number;
  expect(at).toBeGreaterThanOrEqual(before);
  expect(at).toBeLessThanOrEqual(performance.now());
});
