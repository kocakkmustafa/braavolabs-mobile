/** Executes the actual TSX event-handler source with deterministic hook/native
 * boundaries. This is handler unit evidence, not React rendering or device proof. */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { buttonRow, wordSize } from "./buttonRow";
import { createTabDecisions } from "./tabDecisions";

const decisions = new WeakMap<object, { generation: number; shared: ReturnType<typeof createTabDecisions> }>();

export function screenHarness(file: string, surface: "web" | "mobile", screen: "queue" | "dashboard" = "queue") {
  const h: any = { authenticate: async () => ({ success: true }), states: [], refs: [], effects: [], memos: [], calls: [], feedback: [], alerts: [], mounted: true,
    session: { token: "synthetic-token", tenantId: "synthetic-tenant", revision: 1, generation: 1, userId: "synthetic-user" },
    response: { success: true, decision: "APPROVED" }, polls: [],
    row: { id: "synthetic-approval", status: "PENDING", type: "HANDOFF", details: { risk: "low", reversible: true }, description: "Synthetic takeover", reason: "Synthetic takeover", runId: "synthetic-run", createdAt: "2026-10-06T00:00:00Z", amountUsd: null, costUsd: 0, payload: {}, artifact: null } };
  h.ApiError = class extends Error { constructor(readonly status: number, message: string, readonly code?: string) { super(message); } };
  let stateCursor = 0, refCursor = 0, effectCursor = 0, memoCursor = 0;
  const state = () => ({ ...h.session, sessionGeneration: h.session.generation, sessionRevision: h.session.revision,
    _hydrated: true, user: { id: h.session.userId },
    aiConsentAt: h.aiConsentAt === undefined ? "2026-01-01T00:00:00Z" : h.aiConsentAt,
    setConsentSheetVisible: (visible: boolean) => { h.calls.push(["consent", visible]); } });
  const same = (a: any[], b: any[]) => a?.length === b?.length && a.every((x, i) => Object.is(x, b[i]));
  const listeners = new Set<() => void>();
  h.blur = () => listeners.forEach(listener => listener());
  const navigation = {
    isFocused: () => h.focused !== false,
    addListener: (event: string, fn: () => void) => {
      if (event === "blur") listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
  const hooks = {
    useLayoutEffect(fn: any, deps: any[]) { hooks.useEffect(fn, deps); },
    useState(initial: any) {
      const i = stateCursor++;
      if (!(i in h.states)) h.states[i] = typeof initial === "function" ? initial() : initial;
      return [h.states[i], (next: any) => { h.calls.push(["state", i]); h.states[i] = typeof next === "function" ? next(h.states[i]) : next; }];
    },
    useRef(initial: any) { const i = refCursor++; return h.refs[i] ??= { current: initial }; },
    useCallback(fn: any) { return fn; },
    useMemo(fn: any, deps: any[]) { const i = memoCursor++; if (!h.memos[i] || !same(h.memos[i].deps, deps)) h.memos[i] = { deps, value: fn() }; return h.memos[i].value; },
    useEffect(fn: any, deps: any[]) {
      const i = effectCursor++;
      if (!h.effects[i] || !same(h.effects[i].deps, deps)) {
        h.effects[i]?.cleanup?.(); h.effects[i] = { deps, cleanup: fn() };
      }
    },
  };
  const element = (type: any, props: any) => ({ type, props: props ?? {} });
  const t = (key: string, args?: any) => key + (args?.reason ? ": " + args.reason : "");
  const current = (snap: any) => snap.revision === h.session.revision && snap.generation === h.session.generation && snap.tenantId === h.session.tenantId && snap.userId === h.session.userId;
  const getTabDecisions = () => {
    if (h.shared) return h.shared;
    const previous = decisions.get(h.session);
    if (previous && previous.generation === h.session.generation) return previous.shared;
    const shared = createTabDecisions();
    decisions.set(h.session, { generation: h.session.generation, shared });
    return shared;
  };
  const store = Object.assign((selector: any) => selector(state()), { getState: state });
  const approvalRows = () => {
    h.reads = (h.reads ?? 0) + 1;
    if (h.approvalError) throw h.approvalError;
    return h.approvalList ?? [h.row];
  };
  const api: any = {
    decideApproval: async (...args: any[]) => { h.calls.push(["post", ...args]); if (h.decideApi) return h.decideApi(...args); if (h.reject) throw h.reject; return await (h.pending ?? h.response); },
    // An older server has no such way; `h.open` stands for one that has.
    openApproval: async (...args: any[]) => { h.calls.push(["open", ...args]); if (h.open) return h.open(...args); throw new h.ApiError(404, "Not found"); },
    listApprovals: async () => approvalRows(),
    inboxApprovalGroups: async () => ({ groups: [{ runId: h.row.runId, runTitle: "Synthetic run", approvals: approvalRows() }], nextCursor: h.nextCursor ?? null }),
    inboxRuns: async (...args: any[]) => { h.calls.push(["runs", args[1], args[2] ?? null]); return { runs: [], nextCursor: null }; },
    listApprovalsPage: async (...args: any[]) => {
      h.calls.push(["history", args[1], args[2] ?? null]);
      if (h.historyFail) throw new Error("history down");
      const approvals = (h.history ?? {})[args[1]] ?? [];
      return { approvals, nextCursor: null };
    }, health: async () => ({}), usage: async () => ({}), finance: async () => ({}),
    listCompanies: async () => [], listPipelines: async () => [], listScheduledPipelines: async () => [], activityLog: async () => ({ logs: [] }), me: async () => ({ tenant: { plan: "TRIAL" } }), listRuns: async () => ({ runs: [] }),
  };
  const placeholder = new Proxy({ default: () => null }, { get: (obj: any, key: any) => key in obj ? obj[key] : () => null });
  const cache = new Map<string, any>();
  function load(path: string): any {
    if (cache.has(path)) return cache.get(path);
    const mod = { exports: {} as any }; cache.set(path, mod.exports);
    const code = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
    const requireLocal = (name: string): any => {
      if (name === "react") return hooks;
      if (name === "react/jsx-runtime") return { jsx: element, jsxs: element, Fragment: "Fragment" };
      if (name === "next-intl") return { useTranslations: () => t };
      if (name === "react-native") return new Proxy({ AppState: {
        get currentState() { return h.foreground ?? "active"; },
        addEventListener: (_: string, fn: (state: string) => void) => {
          h.appState = fn;
          return { remove: () => { h.appState = undefined; } };
        },
      }, Platform: { get Version() { return h.version ?? 34; }, get OS() { return h.os ?? "android"; } }, Alert: { alert: (...args: any[]) => h.alerts.push(args) }, useWindowDimensions: () => ({ width: 390, fontScale: 1 }) }, { get: (obj: any, k: any) => k in obj ? obj[k] : String(k) });
      if (name === "expo-local-authentication") return { authenticateAsync: (opts: unknown) => h.authenticate(opts) };
      if (name === "expo-haptics") return { NotificationFeedbackType: { Success: "success", Error: "error" }, ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" }, notificationAsync: (kind: string) => { h.feedback.push(kind); }, impactAsync() {}, selectionAsync() {} };
      if (name === "expo-router") return { useNavigation: () => navigation, useRouter: () => ({ push: (target: string) => { h.calls.push(["push", target]); }, replace() {} }) };
      if (name.endsWith("/safeOpenUrl")) return { openExternalUrl: (url: string) => h.openUrl(url) };
      if (name.endsWith("/api")) return { api, ApiError: h.ApiError, isCanonicalPaidPlan: (plan: string) => plan === "INDIVIDUAL" };
      if (name.endsWith("/store")) return { getTabDecisions, useAppStore: store, captureAuthSession: () => ({ ...h.session }), getAuthSessionSnapshot: () => ({ ...h.session }), isAuthSessionCurrent: current };
      if (name.endsWith("/useAuthGuard")) return { useAuthGuard: () => ({ token: h.session.token, hydrated: true }) };
      if (name.endsWith("/useTheme")) return { useTheme: () => ({ colors: new Proxy({}, { get: () => "#222222" }) }) };
      if (name.endsWith("/i18n")) return { getLocale: () => "en", useT: () => t, t, errorMessage: (error: any, fallback: string) => h.realErrorMessage
        // Opt-in (h.realErrorMessage): mirrors lib/i18n.ts errorMessage, which never shows a raw server string.
        ? (typeof error?.status === "number"
          ? (error.status === 0 ? "common.networkError" : error.status === 401 ? "login.invalidCredentials" : error.status >= 500 ? "common.serverError" : (error.status === 400 || error.status === 422) ? "common.invalidInput" : [402, 403, 409].includes(error.status) ? "The server refused this." : "common.serverError")
          : fallback ?? "common.serverError")
        : error?.message ?? fallback };
      if (name.endsWith("/sounds")) return { sounds: { success: () => h.feedback.push("success"), click: () => h.feedback.push("click"), error: () => h.feedback.push("error") } };
      if (name.endsWith("/offlineFallback")) return {
        withOfflineFallback: (fn: any) => h.withOfflineFallback ? h.withOfflineFallback(fn)
          : h.offlineDeclined ? Promise.resolve({ ran: false }) : fn().then((result: unknown) => ({ ran: true, result })),
      };
      // Controls with an unknown answer: externalAutomationScreens.ui.test.ts.
      if (name.endsWith("/externalDecisionState")) return { useHeldControls: () => [] };
      if (name.endsWith("/useFocusPoll")) return { useFocusPoll: (fn: any) => { h.polls = [fn]; return { lastUpdated: null }; } };
      if (name.endsWith("/activity")) return { filterActivity: (rows: any) => rows };
      if (name.endsWith("/format")) return new Proxy({ currency: () => "$0" }, { get: (obj: any, key: any) => key in obj ? obj[key] : () => "U" });
      if (name.endsWith("/ExactText")) return { ExactText: () => null, ExactLine: () => null, own: (text: string) => ({ own: text }) };
      if (name.endsWith("/buttonRow")) return { buttonRow, wordSize };
      if (name.endsWith("/theme")) return { radii: {} };
      if (name.endsWith("/approvalTarget")) return { get APPROVAL_PUSH_DETAIL() { return h.pushDetail === true; }, get APPROVAL_EXPIRY_HISTORY() { return h.expiryHistory === true; },
        bindApprovalTap: (id: string, owner: any) => { h.calls.push(["tap", id, owner.userId]); return "synthetic-tap"; }, validTarget: (id: unknown) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id) };
      if (name.endsWith("/approvalRecipient")) return { phoneMatches: () => h.phonePaired === true };
      // Build constant of BRA-241 (lib/decisionQueueConfig.ts): the test switches it per run with h.decisionQueueV2.
      if (name.endsWith("/decisionQueueConfig")) return { get ARTIFACT_PREVIEW() { return h.artifactPreview === true; }, get INBOX_OBSERVATIONS() { return h.observations === true; }, get DECISION_QUEUE_V2() { return h.decisionQueueV2 === true; } };
      // These are production decision modules, deliberately NOT mocked.
      if (/\/(approvalDecision|approvalOpen|useApprovalDecision|useTabApprovalDecision|inboxModel|decisionQueue|lockPending|pipelines|scheduleDisclosure|timeAgo|workspaceEmptyState|useDisclosureLink|decisionConsequences|exactText|outsideAsk|controlWords|visibleText|draftPresentation|refusal|refusalCopy)$/.test(name)) {
        const absolute = resolve(dirname(path), name + ".ts");
        if (!existsSync(absolute)) throw new Error("Missing production helper: " + absolute);
        const production = load(absolute);
        if (name.endsWith("/pipelines")) return {
          ...production, get SHOW_SCHEDULE_FAILURE_PAUSE() { return h.failurePause ?? production.SHOW_SCHEDULE_FAILURE_PAUSE; },
        };
        return production;
      }
      return placeholder;
    };
    runInNewContext("(function(require,module,exports){" + code + "\n})", { console, setTimeout, clearTimeout, process: { env: {} } })(requireLocal, mod, mod.exports);
    cache.set(path, mod.exports); return mod.exports;
  }
  const Component = load(file).default;
  h.api = api;
  h.find = (predicate: (node: any) => boolean) => walk(h.tree, predicate);
  function walk(node: any, fn: (n: any) => boolean): any {
    if (!node) return;
    if (Array.isArray(node)) { for (const child of node) { const found = walk(child, fn); if (found) return found; } return; }
    if (typeof node !== "object") return;
    if (fn(node)) return node;
    return walk(node.props?.children, fn);
  }
  h.render = () => { stateCursor = refCursor = effectCursor = memoCursor = 0; h.tree = Component(); return h.tree; };
  h.mount = async () => {
    h.render();
    if (surface === "web") {
      // First effect is the actual queue load; settle its promise callbacks.
      await Promise.resolve(); await Promise.resolve();
    } else await h.polls[0]();
    h.render(); h.calls = []; h.feedback = []; h.alerts = [];
  };
  h.loadMore = () => walk(h.tree, (n) => n.props?.children === "inbox.loadMore").props.onPress();
  h.bucket = (value: string) => walk(h.tree, (n) => Array.isArray(n.props?.options) && n.props?.onChange).props.onChange(value);
  h.card = () => walk(h.tree, (n) => n.props?.approval?.id === h.row.id);
  h.decide = (decision = "APPROVED", defer = false) => {
    if (surface === "web") {
      const button = walk(h.tree, (n) => n.type === "button" && n.props?.onClick && JSON.stringify(n.props.children).includes(decision === "APPROVED" ? "app.approvals.approve" : "app.approvals.reject"));
      if (!button) throw new Error("Actual approval button not found");
      return button.props.onClick();
    }
    const card = walk(h.tree, (n) => n.props?.approval?.id === h.row.id);
    if (!card) throw new Error("Actual approval card not found");
    if (screen === "queue") card.props.onDecide(decision);
    else (decision === "APPROVED" ? card.props.onApprove : card.props.onDeny)(h.row.id);
    const dialog = h.alerts.at(-1);
    const confirm = dialog[2].find((b: any) => b.onPress && b.style !== "cancel").onPress;
    return defer ? confirm : confirm();
  };
  h.postCount = () => h.calls.filter((c: any[]) => c[0] === "post").length;
  h.rows = () => h.states
    .flatMap((st: any) => Array.isArray(st) ? st : Array.isArray(st?.data) ? st.data.flatMap((g: any) => g?.approvals ?? [g]) : [])
    .filter((r: any) => r?.id === h.row.id);
  h.text = () => JSON.stringify([h.states.filter((s: any) => typeof s === "string"), h.alerts]);
  h.unmount = () => { h.mounted = false; for (const effect of h.effects) effect?.cleanup?.(); };
  return h;
}
