import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { wordSize } from "./buttonRow";
import { tileRow } from "./tileRow";
import { SUPPORTED_LOCALES, setLocale, t, errorMessage, paidErrorMessage, type Locale } from "./i18n";
import { api as realApi, ApiError, OfflineBlockedError, setApiRefreshHook, setOfflineModeAccessor } from "./api";
import { getCompanyRunBlockKey } from "./companyLifecycle";
import { acknowledgedRunId, launchBlockKey } from "./templateLaunch";
import { withOfflineFallback } from "./offlineFallback";
import { knownRefusal } from "./refusal";
import { consentUnsupportedText } from "./runCostConsentCopy";
import { PLAYBOOKS_PHONE } from "./decisionQueueConfig";

const native = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock("react-native", () => ({
  Alert: { alert: native.alert },
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));

const raw = readFileSync(new URL("../app/(tabs)/workflows.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("workflows.tsx", raw, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const screen = source.statements.find((n): n is ts.FunctionDeclaration =>
  ts.isFunctionDeclaration(n) && n.name?.text === "WorkflowsScreen");
if (!screen) throw Error("WorkflowsScreen source missing");
const compiled = ts.transpileModule(screen.getText(source), { compilerOptions: {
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

// Execute the actual screen JSX/closures with inert native nodes and API stubs.
// The real offline fallback is used; no native mount, network or AI run occurs.
function fixture(status: unknown = "ACTIVE", opts: {
  locale?: Locale; token?: string | null; consent?: string | null;
  cachedStatus?: unknown; missingCompany?: boolean; enabled?: boolean;
} = {}) {
  setLocale(opts.locale ?? "en", { persist: false });
  const pipelines = ["p", "q"].map(id => ({
    id, companyId: "co", name: "Customer workflow اسم", steps: [], enabled: opts.enabled ?? false,
    company: opts.cachedStatus === undefined ? undefined : { status: opts.cachedStatus },
  }));
  const fresh = { ...pipelines[0], company: opts.missingCompany ? undefined : { status } };
  const state: unknown[] = [pipelines, [], { totalRuns: 0, successRate: 0, cost: 0 }, true, false, null];
  const refs: { current: unknown }[] = [];
  let index = 0, refIndex = 0;
  const consent = vi.fn(), push = vi.fn(), notification = vi.fn();
  const session = { token: opts.token === undefined ? "fixture-token" : opts.token,
    generation: 1, tenantId: "tenant", userId: "user" };
  const store = { aiConsentAt: opts.consent === undefined ? "recorded" : opts.consent, setConsentSheetVisible: consent };
  const getState = () => ({ ...store, token: session.token });
  const visit = { focused: true, blur: () => {} };
  const navigation = {
    isFocused: () => visit.focused,
    addListener: (name: string, listener: () => void) => {
      if (name === "blur") visit.blur = listener;
      return () => { visit.blur = () => {}; };
    },
  };
  let effectIndex = 0;
  const effects: { deps: unknown[]; cleanup?: () => void }[] = [];
  let poll!: () => Promise<void>;
  const api = {
    listPipelines: vi.fn(async () => pipelines),
    listRuns: vi.fn(async () => ({ runs: [] as unknown[] })),
    usage: vi.fn(async () => ({ totalRuns: 4, successRate: 1 })),
    finance: vi.fn(async () => ({ totalCostUsd: 2 })),
    getPipeline: vi.fn(async (_token: string, id: string) => ({ ...fresh, id })),
    triggerRun: vi.fn(async (..._args: Parameters<typeof realApi.triggerRun>) => ({ id: "r" })),
  };
  const fallback = vi.fn(withOfflineFallback);
  const render = runInNewContext(compiled + "\nWorkflowsScreen;", {
    // Flag OFF here; the approval itself runs with the real hook in lib/runCostConsentScreens.ui.test.ts.
    RUN_COST_CONSENT_PHONE: false, RunCostConsentSheet: "RunCostConsentSheet", consentUnsupportedText, knownRefusal,
    useRunCostConsent: () => ({ askCost: async () => false, sheet: { offer: null } }),
    exports: {}, Fragment: "Fragment", ApiError, getCompanyRunBlockKey, acknowledgedRunId, launchBlockKey, isComputerTask: (p: any) => p?.computerTask === true,
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) =>
      ({ type, props: props ?? {}, children }),
    PLAYBOOKS_PHONE, wordSize, tileRow, useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    useTheme: () => ({ colors: {}, gradients: { brand: ["#111", "#222"] } }),
    useT: () => t, useRouter: () => ({ push }),
    useAppStore: Object.assign((selector: (s: unknown) => unknown) => selector(getState()), { getState }),
    getAuthSessionSnapshot: () => ({ ...session }),
    isAuthSessionCurrent: (owner: typeof session) => !!session.token && owner.tenantId === session.tenantId &&
      owner.generation === session.generation && owner.userId === session.userId,
    useNavigation: () => navigation,
    useLayoutEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      const slot = effectIndex++;
      const old = effects[slot];
      if (old && deps.every((d, i) => d === old.deps[i])) return;
      old?.cleanup?.();
      effects[slot] = { deps, cleanup: effect() };
    },
    useState: (initial: unknown) => { const slot = index++;
      if (!(slot in state)) state[slot] = typeof initial === "function" ? initial() : initial;
      return [state[slot], (value: unknown) => {
      state[slot] = typeof value === "function" ? value(state[slot]) : value;
    }]; },
    useRef: (initial: unknown) => { const slot = refIndex++; return refs[slot] ??= { current: initial }; },
    useCallback: (callback: unknown) => callback, useFocusPoll: (fn: typeof poll) => { poll = fn; },
    api, withOfflineFallback: fallback, errorMessage, paidErrorMessage, OfflineBlockedError, Alert: { alert: native.alert },
    Haptics: {
      impactAsync: vi.fn(), selectionAsync: vi.fn(), notificationAsync: notification,
      ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "success", Error: "error" },
    },
    jobState: () => "manual", describeJob: () => ({}),
    JOB_STATE_DOT: { manual: "draft" }, JOB_STATE_LABEL_KEY: { manual: "jobs.stateManual" },
    RUN_DOT: {}, radii: {}, currency: String, percent: String, compactNumber: String, timeAgo: String,
    ...Object.fromEntries(["View", "Text", "ScrollView", "RefreshControl", "MeshBackground",
      "Header", "Skeleton", "EmptyState", "GlassCard", "StatusDot", "SectionHead", "WorkflowRow",
      "KpiTile", "Pressable", "LinearGradient", "RunPlace"].map(name => [name, name])),
  }) as () => Node;
  const rerender = () => { index = 0; refIndex = 0; effectIndex = 0; return elements(render()); };
  const nodes = rerender();
  const buttons = (tree: Node[]) => tree.filter(n => n.type === "Pressable" && n.props.accessibilityRole === "button");
  const initialButtons = buttons(nodes);
  return {
    poll: () => poll(), store, session, visit, pipelines, unmount: () => effects.forEach(effect => effect.cleanup?.()),
    fresh, state, refs, api, consent, push, notification, fallback, nodes, buttons, rerender,
    press: (row = 0) => (initialButtons[row].props.onPress as () => Promise<void>)(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const denied = [
  ["PAUSED", "workflowDetail.companyPaused"], ["ARCHIVED", "workflowDetail.companyArchived"],
  [undefined, "workflowDetail.companyUnavailable"], [null, "workflowDetail.companyUnavailable"],
  ["UNKNOWN", "workflowDetail.companyUnavailable"], ["active", "workflowDetail.companyUnavailable"],
  ["__proto__", "workflowDetail.companyUnavailable"], ["constructor", "workflowDetail.companyUnavailable"],
  [0, "workflowDetail.companyUnavailable"], [{}, "workflowDetail.companyUnavailable"],
] as const;

beforeEach(() => { native.alert.mockReset(); setLocale("en", { persist: false }); });

describe("workflow list quick-run lifecycle", () => {
  it("a computer task opens its own screen and starts nothing (KOD-02)", async () => {
    const f = fixture("ACTIVE");
    f.api.getPipeline.mockImplementation(async (_token: string, id: string) => ({ ...f.fresh, id, computerTask: true }));
    await f.press();
    expect(f.api.triggerRun).not.toHaveBeenCalled();
    expect(f.push).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^\/workflows\/./));
  });

  it.each(["blur", "withdrawal", "renewal", "unchanged"])("revalidates a one-off cloud confirmation before a 401 replay after %s", async change => {
    const f = fixture("ACTIVE");
    f.api.triggerRun.mockImplementation(realApi.triggerRun);
    setOfflineModeAccessor(() => true);
    native.alert.mockImplementationOnce((_title, _body, buttons) => buttons[1].onPress());
    const request = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ id: "r" }) });
    vi.stubGlobal("fetch", request);
    setApiRefreshHook(async () => {
      if (change === "blur") f.visit.blur(); // Back on the same screen before refresh finishes.
      if (change === "withdrawal") f.store.aiConsentAt = null;
      if (change === "renewal") f.store.aiConsentAt = "renewed";
      f.session.token = "rotated";
      return "rotated";
    });
    try {
      await f.press();
      expect(native.alert).toHaveBeenCalledOnce();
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
      setOfflineModeAccessor(null);
      setApiRefreshHook(null);
      vi.unstubAllGlobals();
    }
  });

  it("resets the list for account boundaries, preserving it on token refresh", () => {
    const route = source.statements.find((n): n is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(n) && n.name?.text === "WorkflowsRoute");
    if (!route) throw Error("WorkflowsRoute source missing");
    const code = ts.transpileModule(route.getText(source), { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element",
    } }).outputText;
    const account = { token: "fixture", tenantId: "tenant", user: { id: "person" }, sessionGeneration: 1 };
    const render = runInNewContext(code + "\nWorkflowsRoute;", {
      exports: {}, WorkflowsScreen: "body",
      useAppStore: (selector: (s: typeof account) => unknown) => selector(account),
      element: (_type: string, props: Node["props"]) => props,
    });
    const original = render().key;
    account.token = "rotated";
    expect(render().key).toBe(original);
    account.tenantId = "other";
    const switched = render().key;
    expect(switched).not.toBe(original);
    account.user.id = "next";
    const next = render().key;
    expect(next).not.toBe(switched);
    account.sessionGeneration++;
    expect(render().key).not.toBe(next);
  });

  it.each(["logout", "tenant", "user", "generation", "consent", "renewal", "blur", "hidden", "unmount", "removed", "moved"])(
    "ignores a cloud confirmation after %s", async change => {
      const f = fixture();
      f.api.triggerRun.mockRejectedValueOnce(new OfflineBlockedError("/pipelines/p/run"));
      native.alert.mockImplementationOnce((_title, _body, buttons) => {
        if (change === "logout") f.session.token = null;
        if (change === "tenant") f.session.tenantId = "other";
        if (change === "user") f.session.userId = "other";
        if (change === "generation") f.session.generation++;
        if (change === "consent") f.store.aiConsentAt = null;
        if (change === "renewal") f.store.aiConsentAt = "new";
        if (change === "blur") f.visit.blur(); // Refocused before confirm.
        if (change === "hidden") f.visit.focused = false;
        if (change === "unmount") f.unmount();
        if (change === "removed" || change === "moved") {
          f.state[0] = change === "removed" ? [] : [{ ...f.fresh, companyId: "other" }];
          f.rerender();
          f.state[0] = f.pipelines;
          f.rerender();
        }
        buttons[1].onPress();
      });
      await f.press();
      expect(f.api.getPipeline).toHaveBeenCalledTimes(1);
      expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
      expect(f.push).not.toHaveBeenCalled();
      expect(f.notification).not.toHaveBeenCalled();
    });

  it("keeps an unchanged row through polling and uses rotated tokens on retry", async () => {
    const f = fixture();
    f.api.triggerRun.mockRejectedValueOnce(new OfflineBlockedError("/pipelines/p/run"));
    native.alert.mockImplementationOnce((_title, _body, buttons) => {
      f.session.token = "new";
      f.state[0] = [{ ...f.fresh }];
      f.rerender();
      buttons[1].onPress();
    });
    await f.press();
    expect(f.api.getPipeline).toHaveBeenLastCalledWith("new", "p");
    expect(f.api.triggerRun).toHaveBeenLastCalledWith("new", "p", undefined, { forceCloud: true, canReplayAfterRefresh: expect.any(Function) });
    expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/r");
  });

  it.each(["company", "workflow", "consent", "session", "blur"])("rechecks %s after fetching detail", async change => {
    const f = fixture();
    f.api.getPipeline.mockImplementationOnce(async () => {
      if (change === "company") return { ...f.fresh, companyId: "other" };
      if (change === "workflow") return { ...f.fresh, id: "other" };
      if (change === "consent") f.store.aiConsentAt = null;
      if (change === "session") f.session.generation++;
      if (change === "blur") f.visit.blur();
      return f.fresh;
    });
    await f.press();
    expect(f.api.triggerRun).not.toHaveBeenCalled();
    expect(f.push).not.toHaveBeenCalled();
    expect(f.state[5]).toBeNull();
  });

  it.each(["success", "failure", "offline"])("ignores a late %s after leaving the tab", async result => {
    const f = fixture();
    f.api.triggerRun.mockImplementationOnce(async () => {
      f.visit.blur();
      if (result === "offline") throw new OfflineBlockedError("/pipelines/p/run");
      if (result === "failure") throw new ApiError(500, "failed");
      return { id: "r" };
    });
    native.alert.mockImplementationOnce((_title, _body, buttons) => buttons?.[0].onPress());
    await f.press();
    expect(native.alert).not.toHaveBeenCalled();
    expect(f.push).not.toHaveBeenCalled();
    expect(f.notification).not.toHaveBeenCalled();
    expect(f.state[5]).toBeNull();
  });

  it("requires a valid run acknowledgement and never repeats an ambiguous POST", async () => {
    for (const result of [null, undefined, {}, { id: 1 }, { id: "" }, { id: "x/y" }, { id: "a".repeat(65) },
      { id: "r", companyId: "other" }, { id: "r", pipelineId: "other" }, { id: "r", pipelineId: null }]) {
      const f = fixture();
      f.api.triggerRun.mockResolvedValueOnce(result as never);
      await f.press();
      expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
      expect(f.notification).toHaveBeenCalledExactlyOnceWith("error");
      expect(f.push).not.toHaveBeenCalled();
      expect(f.state[5]).toBeNull();
    }
    const f = fixture();
    const id = "a-_" + "b".repeat(61);
    f.api.triggerRun.mockResolvedValueOnce({ id, pipelineId: "p", companyId: "co" } as never);
    await f.press();
    expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/" + id);
  });

  it.each(SUPPORTED_LOCALES)("%s blocks every denied fresh status despite a stale ACTIVE list row", async locale => {
    for (const [status, key] of denied) {
      // Undefined must be a fresh missing status, not fixture's default ACTIVE.
      const f = fixture(status ?? null, { locale, cachedStatus: "ACTIVE" });
      if (status === undefined) f.api.getPipeline.mockResolvedValueOnce({ ...f.fresh, company: { status: undefined } });
      await f.press();
      expect(f.api.getPipeline).toHaveBeenCalledExactlyOnceWith("fixture-token", "p");
      expect(f.api.triggerRun).not.toHaveBeenCalled();
      expect(native.alert).toHaveBeenLastCalledWith(t("common.error"), t(key));
      expect(t(key)).not.toBe(key);
      expect(f.push).not.toHaveBeenCalled();
      expect(f.notification).not.toHaveBeenCalledWith("success");
      expect(f.state[5]).toBeNull();
      expect(f.buttons(f.rerender()).every(b => b.props.disabled === false)).toBe(true);
    }
  });

  it.each(["ACTIVE", "DRAFT"])("%s permits manual runs even when enabled=false and cached status is stale", async status => {
    for (const cachedStatus of [undefined, "PAUSED", "ARCHIVED"]) {
      const f = fixture(status, { cachedStatus, enabled: false });
      await f.press();
      expect(f.api.getPipeline).toHaveBeenCalledExactlyOnceWith("fixture-token", "p");
      expect(f.api.triggerRun).toHaveBeenCalledExactlyOnceWith("fixture-token", "p", undefined, { canReplayAfterRefresh: expect.any(Function) });
      expect(f.api.getPipeline.mock.invocationCallOrder[0]).toBeLessThan(f.api.triggerRun.mock.invocationCallOrder[0]);
      expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/r");
      expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
      expect(f.state[5]).toBeNull();
    }
  });

  it("fails closed for a missing company or absent detail response", async () => {
    for (const payload of [undefined, null, { id: "p" }, { id: "p", company: null }]) {
      const f = fixture("ACTIVE", { missingCompany: true });
      f.api.getPipeline.mockResolvedValueOnce(payload as never);
      await f.press();
      expect(f.api.triggerRun).not.toHaveBeenCalled();
      expect(native.alert).toHaveBeenLastCalledWith(t("common.error"), t("workflowDetail.companyUnavailable"));
      expect(f.push).not.toHaveBeenCalled();
    }
  });

  it("requires a token and preserves explicit AI consent before fetching or dispatch", async () => {
    const signedOut = fixture("ACTIVE", { token: null });
    await signedOut.press();
    expect(signedOut.api.getPipeline).not.toHaveBeenCalled();
    expect(signedOut.api.triggerRun).not.toHaveBeenCalled();
    const noConsent = fixture("ACTIVE", { consent: null });
    await noConsent.press();
    expect(noConsent.consent).toHaveBeenCalledExactlyOnceWith(true);
    expect(noConsent.fallback).not.toHaveBeenCalled();
    expect(noConsent.api.getPipeline).not.toHaveBeenCalled();
    expect(noConsent.api.triggerRun).not.toHaveBeenCalled();
  });

  it.each([
    ["a fault of the server", async () => { throw new ApiError(500, "Internal server error"); }],
    ["an answer without a run", async () => ({ id: "" })],
  ])("after the start was sent, %s does not say that it failed or invite to repeat", async (_, answer) => {
    const f = fixture("ACTIVE");
    f.api.triggerRun.mockImplementationOnce(answer);
    await f.press();
    expect(native.alert).toHaveBeenLastCalledWith(t("common.error"), t("chat.startUnconfirmed"));
    expect(f.push).not.toHaveBeenCalled();
    f.api.triggerRun.mockImplementationOnce(async () => { throw new ApiError(429, "slow down"); });
    await f.press();
    expect(native.alert).toHaveBeenLastCalledWith(t("common.error"), t("common.serverError"));
  });

  it.each(SUPPORTED_LOCALES)("%s fails closed on a detail-fetch failure without leaking server diagnostics", async locale => {
    const f = fixture("ACTIVE", { locale });
    f.api.getPipeline.mockRejectedValueOnce(new ApiError(503, "SENSITIVE_BACKEND_DIAGNOSTIC"));
    await f.press();
    expect(f.api.triggerRun).not.toHaveBeenCalled();
    expect(native.alert).toHaveBeenLastCalledWith(t("common.error"), errorMessage(new ApiError(503, "ignored"), t("workflows.startRunFailed")));
    expect(JSON.stringify(native.alert.mock.calls)).not.toContain("SENSITIVE_BACKEND_DIAGNOSTIC");
    expect(f.push).not.toHaveBeenCalled();
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("error");
    expect(f.state[5]).toBeNull();
    await f.press(); // The synchronous lock is also released after failure.
    expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
  });

  it.each(SUPPORTED_LOCALES)("%s localizes a server lifecycle conflict after a successful preflight", async locale => {
    const f = fixture("ACTIVE", { locale });
    f.api.triggerRun.mockRejectedValueOnce(new ApiError(409, "SENSITIVE_BACKEND_DIAGNOSTIC"));
    await f.press();
    expect(native.alert).toHaveBeenLastCalledWith(t("common.error"), t("workflowDetail.companyConflict"));
    expect(f.push).not.toHaveBeenCalled();
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("error");
    expect(f.state[5]).toBeNull();
  });

  it("locks synchronously across the same stale closure, other rows and a rerender", async () => {
    const f = fixture();
    const pending = deferred<typeof f.fresh>();
    f.api.getPipeline.mockImplementationOnce(() => pending.promise);
    const first = f.press();
    await f.press(); // Same render: state-only guards cannot prevent this.
    await f.press(1);
    const buttons = f.buttons(f.rerender());
    expect(buttons.map(b => b.props.disabled)).toEqual([true, true]);
    expect(buttons.map(b => b.props.accessibilityState)).toEqual([
      { disabled: true, busy: true }, { disabled: true, busy: false },
    ]);
    await (buttons[1].props.onPress as () => Promise<void>)();
    expect(f.api.getPipeline).toHaveBeenCalledTimes(1);
    expect(f.api.triggerRun).not.toHaveBeenCalled();
    pending.resolve(f.fresh);
    await first;
    expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
    expect(f.buttons(f.rerender()).every(b => b.props.disabled === false)).toBe(true);
    await f.press(1);
    expect(f.api.getPipeline).toHaveBeenLastCalledWith("fixture-token", "q");
    expect(f.api.triggerRun).toHaveBeenLastCalledWith("fixture-token", "q", undefined, { canReplayAfterRefresh: expect.any(Function) });
  });

  it("allows retry after a blocked status becomes eligible without reusing cached state", async () => {
    const f = fixture("PAUSED");
    await f.press();
    f.api.getPipeline.mockResolvedValueOnce({ ...f.fresh, company: { status: "ACTIVE" } });
    await f.press();
    expect(f.api.getPipeline).toHaveBeenCalledTimes(2);
    expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
  });

  it("preserves explicit forceCloud and refetches status on the real offline retry", async () => {
    const f = fixture();
    f.api.triggerRun.mockRejectedValueOnce(new OfflineBlockedError("/pipelines/p/run"));
    native.alert.mockImplementationOnce((_title, _body, buttons) => buttons[1].onPress());
    await f.press();
    expect(f.api.getPipeline).toHaveBeenCalledTimes(2);
    expect(f.api.triggerRun.mock.calls).toEqual([
      ["fixture-token", "p", undefined, { canReplayAfterRefresh: expect.any(Function) }],
      ["fixture-token", "p", undefined, { forceCloud: true, canReplayAfterRefresh: expect.any(Function) }],
    ]);
    expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/r");
  });

  it("blocks a company paused while the user considers the cloud prompt", async () => {
    const f = fixture();
    f.api.getPipeline.mockResolvedValueOnce(f.fresh)
      .mockResolvedValueOnce({ ...f.fresh, company: { status: "PAUSED" } });
    f.api.triggerRun.mockRejectedValueOnce(new OfflineBlockedError("/pipelines/p/run"));
    native.alert.mockImplementationOnce((_title, _body, buttons) => buttons[1].onPress());
    await f.press();
    expect(f.api.getPipeline).toHaveBeenCalledTimes(2);
    expect(f.api.triggerRun).toHaveBeenCalledTimes(1); // Only the locally blocked initial attempt.
    expect(native.alert).toHaveBeenLastCalledWith(t("common.error"), t("workflowDetail.companyPaused"));
    expect(f.push).not.toHaveBeenCalled();
    expect(f.notification).not.toHaveBeenCalledWith("success");
    expect(f.state[5]).toBeNull();
  });

  it.each(["cancel", "dismiss"])("%s of the cloud prompt never retries or reports success", async choice => {
    const f = fixture();
    f.api.triggerRun.mockRejectedValueOnce(new OfflineBlockedError("/pipelines/p/run"));
    native.alert.mockImplementationOnce((_title, _body, buttons, options) =>
      choice === "cancel" ? buttons[0].onPress() : options.onDismiss());
    await f.press();
    expect(f.api.getPipeline).toHaveBeenCalledTimes(1);
    expect(f.api.triggerRun).toHaveBeenCalledTimes(1);
    expect(f.push).not.toHaveBeenCalled();
    expect(f.notification).not.toHaveBeenCalled();
    expect(f.state[5]).toBeNull();
    await f.press();
    expect(f.api.getPipeline).toHaveBeenCalledTimes(2);
  });
});

describe("workflow refresh recovery", () => {
  it.each(["listPipelines", "listRuns"] as const)("shows retry instead of false empty after %s failure", async field => {
    const f = fixture();
    f.state[0] = [];
    f.api.listPipelines.mockResolvedValue([]);
    f.api[field].mockRejectedValueOnce(new ApiError(503, "private"));
    await f.poll();
    const nodes = f.rerender();
    const missing = t(field === "listPipelines" ? "workflows.noPipelines" : "workflows.noRuns");
    expect(nodes.some(n => n.props.title === missing)).toBe(false);
    if (field === "listPipelines") {
      expect(nodes.find(n => n.type === "Header")?.props.subtitle).toBe(t("workflows.subtitle", { scheduled: "—", total: 4 }));
    }
    const retry = nodes.find(n => n.props.action === t("common.retry"))!;
    await (retry.props.onAction as () => Promise<void>)();
    const recovered = f.rerender();
    expect(recovered.some(n => n.props.title === missing)).toBe(true);
    expect(recovered.some(n => n.props.action === t("common.retry"))).toBe(false);
    expect(f.api.triggerRun).not.toHaveBeenCalled();
  });

  it("marks transient cached data and retires rows on access denial", async () => {
    const f = fixture();
    f.api.listPipelines.mockRejectedValueOnce(new ApiError(503, "temporary"));
    await f.poll();
    expect(f.rerender().some(n => n.props.title === t("common.staleData"))).toBe(true);
    expect(f.state[0]).toBe(f.pipelines);
    f.api.listPipelines.mockRejectedValueOnce(new ApiError(403, "forbidden"));
    await f.poll();
    f.rerender();
    await f.press();
    expect(f.api.getPipeline).not.toHaveBeenCalled();
    expect(f.state[0]).toEqual([]);
  });

  it("retires a pending run before a denied list renders and releases its busy state", async () => {
    const f = fixture();
    const pending = deferred<typeof f.fresh>();
    f.api.getPipeline.mockImplementationOnce(() => pending.promise);
    const attempt = f.press();
    expect(f.api.getPipeline).toHaveBeenCalledOnce();
    f.api.listPipelines.mockRejectedValueOnce(new ApiError(403, "denied"));
    await f.poll();
    pending.resolve(f.fresh);
    await attempt;
    expect(f.api.triggerRun).not.toHaveBeenCalled();
    await f.press();
    expect(f.api.getPipeline).toHaveBeenCalledOnce();
    await f.poll();
    expect(f.buttons(f.rerender()).every(button => !button.props.disabled)).toBe(true);
  });

  it("starts one refresh on repeated retry taps and releases the spinner", async () => {
    const f = fixture();
    f.api.finance.mockRejectedValueOnce(new ApiError(500, "private"));
    await f.poll();
    const retry = f.rerender().find(n => n.props.action === t("common.retry"))!.props.onAction as () => Promise<void>;
    const delayed = deferred<typeof f.pipelines>();
    f.api.listPipelines.mockReturnValueOnce(delayed.promise);
    const taps = Promise.all([retry(), retry()]);
    expect(f.api.listPipelines).toHaveBeenCalledTimes(2);
    expect(f.state[4]).toBe(true);
    delayed.resolve(f.pipelines);
    await taps;
    expect(f.state[4]).toBe(false);
    expect(f.api.triggerRun).not.toHaveBeenCalled();
  });

  it.each(["superseded", "session"])("ignores a late %s read", async mode => {
    const f = fixture();
    const delayed = deferred<typeof f.pipelines>();
    f.api.listPipelines.mockReturnValueOnce(delayed.promise);
    const earlier = f.poll();
    if (mode === "session") f.session.generation++;
    else await f.poll();
    delayed.resolve([]);
    await earlier;
    expect(f.state[0]).toEqual(f.pipelines);
  });
});

describe("recent run expansion", () => {
  const recent = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: "run-" + i, pipelineId: "p", status: "COMPLETED", startedAt: "2026-01-01T00:00:00Z",
  }));
  const head = (nodes: Node[]) => nodes.find(n => n.props.title === t("workflows.recentRuns"))!.props;
  const rows = (nodes: Node[]) => nodes.filter(n => n.type === "WorkflowRow");

  it.each([0, 1, 8])("omits an inert action for %i recent runs", count => {
    const f = fixture();
    f.state[1] = recent(count);
    expect(head(f.rerender()).action).toBeUndefined();
  });

  it("reveals fetched rows without another request and stays expanded on refresh", async () => {
    const f = fixture();
    f.state[0] = [];
    f.state[1] = recent(25);
    const before = f.rerender();
    expect(rows(before)).toHaveLength(8);
    expect(head(before).action).toContain(t("inbox.loadMore"));
    (head(before).onAction as () => void)();
    const after = f.rerender();
    expect(rows(after)).toHaveLength(25);
    expect(head(after).action).toBeUndefined();
    expect(f.api.listRuns).not.toHaveBeenCalled();
    (rows(after)[24].props.onPress as () => void)();
    expect(f.push).toHaveBeenCalledExactlyOnceWith("/runs/run-24");
    f.api.listPipelines.mockResolvedValue([]);
    f.api.listRuns.mockResolvedValue({ runs: recent(25) });
    await f.poll();
    expect(rows(f.rerender())).toHaveLength(25);
    expect(f.api.triggerRun).not.toHaveBeenCalled();
  });

  it("excludes invalid or repeated route IDs from hidden results without losing valid rows", async () => {
    const f = fixture();
    const runs = recent(9);
    f.api.listPipelines.mockResolvedValue([]);
    f.api.listRuns.mockResolvedValue({ runs: [...runs, runs[8], { ...runs[8], id: "../settings" }, null] });
    await f.poll();
    const preview = f.rerender();
    expect(head(preview).action).toBe(t("inbox.loadMore") + " (1)");
    (head(preview).onAction as () => void)();
    expect(rows(f.rerender())).toHaveLength(9);
  });

  it.each(["removed", "session", "blur", "return", "unmount"])("retires a %s run link", boundary => {
    const f = fixture();
    f.state[0] = [];
    f.state[1] = recent(1);
    const open = rows(f.rerender())[0].props.onPress as () => void;
    if (boundary === "removed") { f.state[1] = []; f.rerender(); }
    if (boundary === "session") f.session.generation++;
    if (boundary === "blur") f.visit.focused = false;
    if (boundary === "return") { f.visit.blur(); f.rerender(); }
    if (boundary === "unmount") f.unmount();
    open();
    expect(f.push).not.toHaveBeenCalled();
  });
});

describe("workflow row ownership", () => {
  const detail = (tree: Node[]) => tree.find(n => n.type === "WorkflowRow")!.props.onPress as () => void;

  it.each(["removed", "session", "blur", "return", "unmount", "denied"])("expires a %s workflow link", async change => {
    const f = fixture();
    const open = detail(f.nodes);
    if (change === "removed") { f.state[0] = []; f.rerender(); }
    if (change === "session") f.session.generation++;
    if (change === "blur") f.visit.focused = false;
    if (change === "return") { f.visit.blur(); f.rerender(); }
    if (change === "unmount") f.unmount();
    if (change === "denied") {
      f.api.listPipelines.mockRejectedValueOnce(new ApiError(403, "denied"));
      await f.poll();
    }
    open();
    expect(f.push).not.toHaveBeenCalled();
  });

  it("accepts only current quick-run and detail controls after refocus", async () => {
    const f = fixture();
    f.visit.blur();
    const current = f.rerender();
    await f.press();
    expect(f.api.getPipeline).not.toHaveBeenCalled();
    detail(current)();
    expect(f.push).toHaveBeenCalledExactlyOnceWith("/workflows/p");
    await (f.buttons(current)[0].props.onPress as () => Promise<void>)();
    expect(f.api.triggerRun).toHaveBeenCalledOnce();
  });

  it("omits ambiguous and malformed pipeline route IDs while keeping valid controls", async () => {
    const f = fixture();
    const [p, q] = f.pipelines;
    f.api.listPipelines.mockResolvedValue([p, { ...p, companyId: "another" }, { ...p, id: "../runs" }, q]);
    await f.poll();
    const current = f.rerender();
    expect(f.buttons(current)).toHaveLength(1);
    detail(current)();
    expect(f.push).toHaveBeenCalledExactlyOnceWith("/workflows/q");
  });
});

it.each(["removed", "duplicate", "moved"])("retires a %s quick-run before the next React commit", async change => {
  const f = fixture();
  const pending = deferred<typeof f.fresh>();
  f.api.getPipeline.mockImplementationOnce(() => pending.promise);
  const attempt = f.press();
  const [p, q] = f.pipelines;
  f.api.listPipelines.mockResolvedValue(change === "removed" ? [q]
    : change === "duplicate" ? [p, p, q] : [{ ...p, companyId: "other" }, q]);
  await f.poll();
  pending.resolve(f.fresh);
  await attempt;
  expect(f.api.triggerRun).not.toHaveBeenCalled();
  const open = f.nodes.find(n => n.type === "WorkflowRow")!.props.onPress as () => void;
  open();
  expect(f.push).not.toHaveBeenCalled();
  await f.press();
  expect(f.api.getPipeline).toHaveBeenCalledOnce();
});

it("expires a removed run immediately on the read result", async () => {
  const f = fixture();
  f.state[0] = [];
  f.state[1] = [{ id: "old", status: "COMPLETED" }];
  const open = f.rerender().find(n => n.type === "WorkflowRow")!.props.onPress as () => void;
  await f.poll();
  open();
  expect(f.push).not.toHaveBeenCalled();
});
