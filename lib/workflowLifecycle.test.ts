import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
vi.mock("react-native", () => ({ I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import { SUPPORTED_LOCALES, setLocale, t, errorMessage, type Locale } from "./i18n";
import { ApiError } from "./api";
import { getCompanyRunBlockKey } from "./companyLifecycle";
import { createSequence, detailFailure, detailView, showStaleNotice } from "./loadState";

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
  const pipeline = { id: "p", name: "Customer workflow اسم", description: null, enabled: opts.enabled ?? false,
    company: opts.missingCompany ? undefined : { status }, steps: [{ name: "Customer step", description: "User content unchanged" }] };
  const state: unknown[] = [pipeline, true, false, opts.running ?? false, null, true, null];
  let index = 0;
  const consent = vi.fn();
  const push = vi.fn();
  const notification = vi.fn();
  const api = { getPipeline: vi.fn(async () => pipeline), pipelineCostEstimate: vi.fn(), triggerRun: vi.fn(async () => ({ id: "r" })) };
  const fallback = vi.fn(async (action: (opts?: { forceCloud?: boolean }) => Promise<unknown>) => ({ ran: true, result: await action() }));
  const render = runInNewContext(`${compiled}\nWorkflowDetail;`, {
    exports: {}, Fragment: "Fragment", ApiError, getCompanyRunBlockKey, createSequence, detailFailure, detailView, showStaleNotice, useRef: (v: unknown) => ({ current: v }),
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: {} }), useT: () => t,
    useLocalSearchParams: () => ({ id: "p" }), useRouter: () => ({ push }),
    useAppStore: (selector: (s: unknown) => unknown) => selector({ token: "fixture-token", aiConsentAt: opts.consent === undefined ? "recorded" : opts.consent, setConsentSheetVisible: consent }),
    useState: () => { const slot = index++; return [state[slot], (value: unknown) => { state[slot] = typeof value === "function" ? value(state[slot]) : value; }]; },
    useCallback: (callback: unknown) => callback, useEffect: vi.fn(),
    api, withOfflineFallback: fallback, errorMessage,
    Haptics: { notificationAsync: notification, NotificationFeedbackType: { Success: "success", Error: "error" } },
    ...Object.fromEntries(["View", "Text", "ScrollView", "RefreshControl", "MeshBackground", "BackHeader", "Skeleton", "EmptyState", "GlassCard", "Icon", "StatusPill", "CostEstimateRow", "Button", "SectionHead", "PipelineStep"].map(name => [name, name])),
  }) as () => Node;
  const rerender = () => { index = 0; return elements(render()); };
  const nodes = rerender();
  const button = nodes.find(n => n.type === "Button")!;
  return { pipeline, state, api, consent, push, notification, fallback, nodes, button, rerender,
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
      expect(f.api.triggerRun).toHaveBeenCalledExactlyOnceWith("fixture-token", "p", undefined, undefined);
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

  it("retains explicit one-action cloud options and cancel-without-success", async () => {
    const f = fixture("ACTIVE");
    f.fallback.mockImplementationOnce(async action => ({ ran: true, result: await action({ forceCloud: true }) }));
    await f.press();
    expect(f.api.triggerRun).toHaveBeenCalledExactlyOnceWith("fixture-token", "p", undefined, { forceCloud: true });
    const cancelled = fixture("DRAFT");
    cancelled.fallback.mockResolvedValueOnce({ ran: false } as never);
    await cancelled.press();
    expect(cancelled.api.triggerRun).not.toHaveBeenCalled();
    expect(cancelled.push).not.toHaveBeenCalled();
    expect(cancelled.notification).not.toHaveBeenCalled();
    expect(cancelled.state[3]).toBe(false);
  });
});
