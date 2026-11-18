import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";

const native = vi.hoisted(() => ({ alert: vi.fn() }));
vi.mock("react-native", () => ({
  Alert: { alert: native.alert },
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { SUPPORTED_LOCALES, setLocale, t, errorMessage, type Locale } from "./i18n";
import { ApiError, OfflineBlockedError } from "./api";
import { getCompanyRunBlockKey } from "./companyLifecycle";
import { withOfflineFallback } from "./offlineFallback";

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
    id, name: "Customer workflow اسم", steps: [], enabled: opts.enabled ?? false,
    company: opts.cachedStatus === undefined ? undefined : { status: opts.cachedStatus },
  }));
  const fresh = { ...pipelines[0], company: opts.missingCompany ? undefined : { status } };
  const state: unknown[] = [pipelines, [], { totalRuns: 0, successRate: 0, cost: 0 }, true, false, null];
  const refs: { current: unknown }[] = [];
  let index = 0, refIndex = 0;
  const consent = vi.fn(), push = vi.fn(), notification = vi.fn();
  const api = {
    getPipeline: vi.fn(async (_token: string, id: string) => ({ ...fresh, id })),
    triggerRun: vi.fn(async (_token: string, _id: string, _input?: unknown, _opts?: { forceCloud?: boolean }) => ({ id: "r" })),
  };
  const fallback = vi.fn(withOfflineFallback);
  const render = runInNewContext(compiled + "\nWorkflowsScreen;", {
    exports: {}, Fragment: "Fragment", ApiError, getCompanyRunBlockKey,
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) =>
      ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: {}, gradients: { brand: ["#111", "#222"] } }),
    useT: () => t, useRouter: () => ({ push }),
    useAppStore: (selector: (s: unknown) => unknown) => selector({
      token: opts.token === undefined ? "fixture-token" : opts.token,
      aiConsentAt: opts.consent === undefined ? "recorded" : opts.consent,
      setConsentSheetVisible: consent,
    }),
    useState: () => { const slot = index++; return [state[slot], (value: unknown) => {
      state[slot] = typeof value === "function" ? value(state[slot]) : value;
    }]; },
    useRef: (initial: unknown) => { const slot = refIndex++; return refs[slot] ??= { current: initial }; },
    useCallback: (callback: unknown) => callback, useFocusPoll: vi.fn(),
    api, withOfflineFallback: fallback, errorMessage, Alert: { alert: native.alert },
    Haptics: {
      impactAsync: vi.fn(), selectionAsync: vi.fn(), notificationAsync: notification,
      ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "success", Error: "error" },
    },
    jobState: () => "manual", describeJob: () => ({}),
    JOB_STATE_DOT: { manual: "draft" }, JOB_STATE_LABEL_KEY: { manual: "jobs.stateManual" },
    RUN_DOT: {}, radii: {}, currency: String, percent: String, compactNumber: String, timeAgo: String,
    ...Object.fromEntries(["View", "Text", "ScrollView", "RefreshControl", "MeshBackground",
      "Header", "Skeleton", "EmptyState", "GlassCard", "StatusDot", "SectionHead", "WorkflowRow",
      "KpiTile", "Pressable", "LinearGradient"].map(name => [name, name])),
  }) as () => Node;
  const rerender = () => { index = 0; refIndex = 0; return elements(render()); };
  const nodes = rerender();
  const buttons = (tree: Node[]) => tree.filter(n => n.type === "Pressable" && n.props.accessibilityRole === "button");
  const initialButtons = buttons(nodes);
  return {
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
      expect(f.api.triggerRun).toHaveBeenCalledExactlyOnceWith("fixture-token", "p", undefined, undefined);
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
    expect(f.api.triggerRun).toHaveBeenLastCalledWith("fixture-token", "q", undefined, undefined);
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
      ["fixture-token", "p", undefined, undefined],
      ["fixture-token", "p", undefined, { forceCloud: true }],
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
