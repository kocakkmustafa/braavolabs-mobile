import { runSpend } from "./runSpend";
import { computerTargetEnabled } from "./computerTarget";
import { receiptsSettling } from "./receiptCoverage";
import { computerLocation } from "./computerLocation";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { observedSources } from "./costSources";
import { heldStop, holdStop, rereadStop } from "./signedStop";
import { noteRunStatus, noteStop, onStopOutcome, stopOutcome, type StopOutcome } from "./stopOutcome";
import { screenHarness } from "./approval-handler-harness";
import { createTabDecisions } from "./tabDecisions";
import { readFileSync } from "node:fs";
import { URL, fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { alertsInTurn } from "./alertQueue";
import { announceCommand } from "./announceCommand";
import { withOfflineFallback } from "./offlineFallback";
import { saidHandoff } from "./refusal";
import { useApprovalDecision } from "./useApprovalDecision";
import { ANSWER_MAX_CHARS, checkAnswer, decideFailureKind, refusalKey } from "./decisionQueue";
import { wholeQuestion } from "./inboxModel";

const native = vi.hoisted(() => ({ announce: vi.fn(), alert: vi.fn(), ref: vi.fn(), memo: vi.fn(), effect: vi.fn() }));
vi.mock("react", () => ({
  useEffect: native.effect, useState: vi.fn(), useRef: native.ref, useMemo: native.memo,
  useCallback: (fn: unknown) => fn,
}));
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibility: native.announce }, Alert: { alert: native.alert }, I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" },
}));
vi.mock("expo-crypto", () => ({ getRandomBytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)) }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { api, ApiError, OfflineBlockedError, setApiRefreshHook, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";
import { SUPPORTED_LOCALES, formatDate, setLocale, t, errorMessage } from "./i18n";
import * as panel from "./companyPanel";
import * as protocol from "./companion";
import * as relayChat from "./relayChat";
import * as sealedCompanion from "./sealedCompanion";
import type { RelayKey } from "./phoneInstallation";
import { fakeComputer, lastingPhone } from "./sealedCompanion.fixture";
import { COMPANY_MASCOT, companionMotion, companionMotionStatus, runMotion } from "./brandMotion";
import { isLiveRunStatus, isStoppableRunStatus, milestoneWait, runStatusLabelKey } from "./runStatus";
import { currency } from "./format";
import { jobName } from "./outsideAsk";
import { goneKey, waitingDate, waitingLines } from "./approvalOpen";

// Secure storage of the phone, for the sealed session only.
const vault = { items: new Map<string, string>(), getItem: async (k: string) => vault.items.get(k) ?? null, setItem: async (k: string, v: string) => { vault.items.set(k, v); } };

type Node = { type: string; props: Record<string, any>; children: unknown[] };
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("type" in value) || !("children" in value)) return [];
  const node = value as Node;
  return [node, ...node.children.flatMap(nodes), ...Object.values(node.props).flatMap(nodes)];
}
const screens = {
  panel: ["../app/companion/company/[id].tsx", "CompanyPanelScreen"],
  daemon: ["../app/companion/chat/[id].tsx", "DaemonChatScreen"],
  list: ["../app/companion/index.tsx", "CompanionListBody"],
  companion: ["../app/companion/[id].tsx", "CompanionDetailBody"],
  run: ["../app/runs/[id].tsx", "RunDetailScreen"],
} as const;
const compiled = Object.fromEntries(Object.entries({ ...screens, poll: ["./useFocusPoll.ts", "useFocusPoll"] as const, route: ["../app/runs/[id].tsx", "RunDetailRoute"] as const }).map(([key, [path, name]]) => {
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
let signIns = 0; // Stop outcomes outlive the run screen, so every run fixture is a sign-in of its own.
function fixture(screen: keyof typeof screens, opts: { generation?: number; reread?: (runId: string) => void; costs?: boolean; location?: boolean; consent?: string | null; timed?: boolean; mascot?: boolean; phone?: PhoneSession; record?: () => Promise<string>; held?: (...args: any[]) => unknown; diagnosis?: boolean; clock?: DateConstructor; sent?: relayChat.LocalChatEntry[]; receipts?: boolean; sealed?: boolean; lasting?: RelayKey } = {}) {
  if (screen === "companion") vi.spyOn(api, "listRelaySessions").mockResolvedValue({ sessions: [{ sessionId: "fixture-session", surface: "cli", status: "active", createdAt: "2026-10-16T00:00:00Z", ...(opts.sealed ? { sealed: true } : {}) }] });
  const currentScope = { current: "scope-A" };
  const push = vi.fn();
  let sent: relayChat.LocalChatEntry[] = opts.sent ?? [];
  const firstSent = sent;
  let sentSlot = -1;
  const navigation = {
    isFocused: () => true,
    blur: () => {},
    focus: () => {},
    addListener: (event: string, callback: () => void) => {
      if (event !== "blur" && event !== "focus") return () => {};
      navigation[event] = callback;
      return () => { navigation[event] = () => {}; };
    },
  };
  const state: unknown[] = [], refs: Array<{ current: unknown }> = [];
  let slot = 0, ref = 0;
  let load!: () => Promise<void>;
  let pollEnabled = false;
  const alert = native.alert.mockReset(), notification = vi.fn(), announce = native.announce.mockReset();
  // Preserve the real decision hook's owner, in-flight and settled sets across renders.
  let memo: unknown;
  const cleanups: (() => void)[] = [];
  native.memo.mockImplementation((init) => memo ??= init());
  native.ref.mockImplementation((initial) => refs[ref++] ??= { current: initial });
  let hookMounted = false;
  native.effect.mockImplementation((effect) => {
    if (!hookMounted) { cleanups.push(effect()); hookMounted = true; }
  });
  const shared = createTabDecisions();
  const session = { generation: opts.generation ?? (screen === "run" ? ++signIns : 1), token: "synthetic-token" as string | null, userId: "synthetic-user", tenantId: "synthetic-tenant" };
  const store = { approvalsOnPhone: true, aiConsentAt: opts.consent === undefined ? "synthetic-consent" : opts.consent, setConsentSheetVisible: vi.fn() };
  const getState = () => ({ ...store, token: session.token });
  const effects: { deps: unknown[]; end?: () => void }[] = [];
  let effectSlot = 0;
  let focused = false;
  const changes = new Set<(state: string) => void>();
  const appState = { currentState: "active", addEventListener: (_: string, fn: (state: string) => void) => {
    changes.add(fn);
    return { remove: () => changes.delete(fn) };
  } };
  const render = runInNewContext((opts.timed ? compiled.poll + "\n" : "") + compiled[screen], {
    AbortController, setTimeout, clearTimeout,
    // Its own context has its own real clock: with fake timers the screen must read the same clock as they do.
    get Date() { return opts.clock ?? Date; },
    AppState: appState,
    useFocusEffect: (setup: () => () => void) => {
      if (!focused) { focused = true; cleanups.push(setup()); }
    },
    exports: {}, Fragment: "Fragment", LIVE: ["PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL"], STOPPABLE: ["RUNNING", "PAUSED", "WAITING_APPROVAL"], POLL_INTERVAL_MS: 2500,
    element: (type: string, props: Node["props"] | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: new Proxy({}, { get: () => "#112233" }) }), useT: () => t, useKeptText: () => {},
    useLocalSearchParams: () => ({ id: "fixture-session", surface: "cli", status: "running" }),
    useRouter: () => ({ push, replace: push }), URLSearchParams,
    useNavigation: () => navigation,
    useSafeAreaInsets: () => ({ bottom: 0 }), getSent: () => sent, isSentHydrated: () => true, subscribeSent: () => () => {}, hydrateSent: () => {}, requestAnimationFrame: () => 0,
    updateSent: (_id: string, fn: (rows: relayChat.LocalChatEntry[]) => relayChat.LocalChatEntry[]) => { sent = fn(sent); },
    ...panel, Pill: "Pill", SectionTitle: "SectionTitle", POLL_MS: 3000, timeAgo: () => "now", timeUntil: () => null, POLL_IDLE_MS: 2500, POLL_LIVE_MS: 1000, COUNTER_FROM: 3500, SEND_BEFORE_STOP_MS: 10_000,
    MicButton: "MicButton", GrowingTextInput: "TextInput", Bubble: "Bubble", IconSend: "IconSend", IconStop: "IconStop",
    useAppStore: Object.assign((select: (state: unknown) => unknown) => select(getState()), { getState }),
    getTabDecisions: () => shared, getAuthSessionSnapshot: () => ({ ...session }),
    isAuthSessionCurrent: (snapshot: typeof session) => snapshot.generation === session.generation &&
      snapshot.userId === session.userId && snapshot.tenantId === session.tenantId && (snapshot.token === null) === (session.token === null),
    useState: (initial: unknown) => {
      const current = slot++;
      if (!(current in state)) state[current] = typeof initial === "function" ? initial() : initial;
      return [state[current], (next: unknown) => { state[current] = typeof next === "function" ? next(state[current]) : next; }];
    },
    useRef: (initial: unknown) => refs[ref++] ??= { current: initial },
    useCallback: (fn: () => Promise<void>) => { if (slot > 0 && !load) load = fn; return fn; },
    useMemo: (fn: () => unknown) => fn(),
    // Only the sealed session's own effects need to run; the others stay as they were for every test.
    useEffect: opts.sealed ? (effect: () => (() => void) | undefined, deps: unknown[]) => {
      const at = effectSlot++, before = effects[at];
      if (before && before.deps.every((d, i) => d === deps[i])) return;
      before?.end?.();
      effects[at] = { deps, end: effect() };
    } : vi.fn(),
    useLayoutEffect: (effect: () => () => void) => {
      if ((screen === "run" || screen === "companion" || screen === "list" || screen === "daemon" || screen === "panel") && !cleanups.length) cleanups.push(effect());
    },
    useFocusPoll: (fn: () => Promise<void>, opts: { enabled?: boolean }) => {
      load = fn; pollEnabled = opts.enabled ?? true;
      return { refresh: () => fn().catch(() => {}) };
    },
    runSpend, receiptsSettling, observedSources, RUN_COST_ATTRIBUTION: opts.costs ?? false,
    computerLocation, RUN_LOCATION: opts.location ?? false,
    relayKey: async () => opts.lasting ?? null, relayKeyCounted: () => {}, useHeldInstallation: () => opts.lasting?.kid ?? null,
    phoneMatches, useApprovalPhone: () => opts.phone ?? null, noteRunStatus, onStopOutcome, stopOutcome, rereadStop: opts.reread ?? rereadStop,
    // A synthetic record goes through the real store, as in signedStop.ts.
    heldStop: (runId: string, owner: typeof session, ...rest: unknown[]) => {
      const record = (opts.held ?? (() => opts.record ?? null))(runId, owner, ...rest) as (() => Promise<StopOutcome>) | null;
      if (!record || opts.held === heldStop) return record;
      return async (settled: (outcome: StopOutcome) => void) => {
        noteStop(owner, runId, "signing");
        const outcome = await record();
        noteStop(owner, runId, outcome);
        settled(outcome);
      };
    },
    api, ApiError, OfflineBlockedError, errorMessage, ...protocol, ...relayChat, COMPANY_MASCOT: opts.mascot ?? COMPANY_MASCOT, SESSION_DIAGNOSTICS: opts.diagnosis ?? protocol.SESSION_DIAGNOSTICS,
    companionMotion, companionMotionStatus, runMotion, currency, jobName, computerTargetEnabled,
    RELAY_RECEIPTS: opts.receipts ?? false, MEMORY_ASK: false,
    ...sealedCompanion, SEALED_COMPANION: opts.sealed ?? false, getRandomBytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)), secureStorage: vault,
    isLiveRunStatus, isStoppableRunStatus, milestoneWait, runStatusLabelKey,
    SealedCompanionCard: "SealedCompanionCard", OrderedReviewsNotice: "OrderedReviewsNotice", useHeldControls: () => [], withOfflineFallback, useApprovalDecision, saidHandoff, checkAnswer, wholeQuestion, goneKey, waitingLines, waitingDate, formatDate, decideFailureKind, refusalKey, ANSWER_MAX_CHARS,
    Haptics: { selectionAsync: vi.fn(), notificationAsync: notification, impactAsync: vi.fn(), NotificationFeedbackType: { Success: "success", Error: "error" }, ImpactFeedbackStyle: { Light: "light" } },
    announceCommand, Alert: { alert }, Platform: { OS: "ios" }, radii: {},
    ...Object.fromEntries(["DrawerHost", "RunExecutorLine", "View", "Text", "BackHeader", "ScrollView", "RefreshControl", "Skeleton", "EmptyState", "SessionRow",
      "KeyboardAvoidingView", "MeshBackground", "Pressable", "Icon", "StatusDot", "BrandMascot", "EventRow", "CompanionSteerComposer",
      "RunChat", "RunHostLine", "RunCostApproval", "CodeTaskMachineLine", "SpendStopNotice", "RunReceipts", "SavePlaybookSection", "RunMemoryAsk", "RunMemoryHint", "KeptMedia", "SteerComposer", "ExactText", "GlassCard", "TextInput", "Button", "StepNode", "ReportOutputRow", "BurnMeterCard"].map(name => [name, name])),
  }) as () => Node;
  const rerender = () => { slot = 0; ref = 0; effectSlot = 0; return nodes((render as any)({ id: "fixture-session", sessionId: "fixture-session", scope: "scope-A", currentScope })); };
  rerender();
  return { changeAppState: (state: string) => {
    appState.currentState = state;
    changes.forEach(fn => fn(state));
  }, rerender, store, shared, push, sent: () => sent, /** The effect that hands the shared thread to the screen does not run here. */ showSent: () => { if (sentSlot < 0) sentSlot = state.indexOf(firstSent); state[sentSlot] = sent; }, replaceSent: (rows: relayChat.LocalChatEntry[]) => { sent = rows; }, navigation, unmount: () => cleanups.forEach(fn => fn()), load: () => load().catch(() => {}), alert, notification, announce, session, pollEnabled: () => pollEnabled, currentScope };
}
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data });
let fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  protocol.dropUnansweredCommands();
  setOfflineModeAccessor(null); setAuthSessionAccessor(null);
  setLocale("en", { persist: false });
});
afterEach(() => { setApiRefreshHook(null); setAuthSessionAccessor(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); setLocale("en", { persist: false }); });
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

  it("run: receipts stand for the read run only, and a stopped run is read again until they settle", async () => {
    const f = fixture("run");
    const open = { version: "run-receipts.v1", runId: run.id, status: "partial", pending: 1, match: { status: "pending" } };
    const ended = { ...run, status: "CANCELLED", receiptUsage: open };
    fetcher.mockResolvedValueOnce(ok(ended)); await f.load();
    const shown = f.rerender().find(n => n.type === "RunReceipts");
    expect(shown?.props).toMatchObject({ runId: run.id, detail: { receiptUsage: open } });
    expect(f.pollEnabled()).toBe(true);
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect")); await f.load();
    expect(f.rerender().some(n => n.type === "RunReceipts")).toBe(false);
    fetcher.mockImplementation(async () => ok({ ...ended })); // every answer is its own object, as parsed JSON is
    for (let n = 0; n < 14; n++) { await f.load(); f.rerender(); }
    // A lost connection uses up none of the reads, so the screen comes back by itself.
    for (let n = 0; n < 20; n++) { fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect")); await f.load(); f.rerender(); }
    expect(f.pollEnabled()).toBe(true);
    await f.load();
    expect(f.rerender().some(n => n.type === "RunReceipts")).toBe(true);
    expect(f.pollEnabled()).toBe(false); // a hold can stay open for a day: not for ever
  });

  it("run: settled receipts, or none, end the polling with the run", async () => {
    for (const receiptUsage of [undefined, { version: "run-receipts.v1", runId: run.id, status: "partial", pending: 0, match: { status: "matched" } }]) {
      const f = fixture("run");
      fetcher.mockResolvedValueOnce(ok({ ...run, status: "COMPLETED", receiptUsage })); await f.load();
      f.rerender();
      expect(f.pollEnabled()).toBe(false);
    }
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

  it("a question that is cut has no answer field on the run page", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok({ ...run, approvals: [{ id: "a1", type: "INPUT", status: "PENDING", description: "Beginning", descriptionCut: true }] }));
    await f.load();
    const drawn = f.rerender();
    expect(drawn.some(n => n.type === "TextInput" && n.props.placeholder === t("runDetail.answerPlaceholder"))).toBe(false);
    expect(drawn.some(n => n.type === "Text" && n.children.includes(t("approvals.artifactCut")))).toBe(true);
    expect(drawn.some(n => n.type === "Button" && n.children.includes(t("runDetail.sendAnswer")))).toBe(false);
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

describe("companion command receipts (EXPO_PUBLIC_RELAY_RECEIPTS)", () => {
  type Fixture = ReturnType<typeof fixture>;
  let seq = 0;
  const signal = (body: Record<string, unknown>) => ({ sessionId: "fixture-session", seq: ++seq, ts: "2026-10-16T00:00:00Z", ...body });
  const page = async (f: Fixture, events: Array<{ seq: number }> = [], ended = false) => {
    fetcher.mockResolvedValueOnce(ok({ events, lastSeq: seq, ended }));
    f.rerender();
    await f.load();
  };
  /** The server receipt: echoes the commandId of the request, like a relay with its switch on. */
  const relayOn = () => fetcher.mockImplementationOnce(async (_url: string, init: { body: string }) =>
    ok({ success: true, commandId: JSON.parse(init.body).commandId, duplicate: false }));
  const composer = (f: Fixture) => f.rerender().find(n => n.type === "CompanionSteerComposer")?.props;
  const shown = (f: Fixture) => composer(f)?.feedback ??
    f.rerender().find(n => n.type === "Text" && n.props.accessibilityRole === "alert")?.children[0];
  const bodies = () => fetcher.mock.calls.filter(c => c[1]?.method === "POST").map(c => JSON.parse(c[1].body));
  const urls = () => fetcher.mock.calls.filter(c => c[1]?.method !== "POST").map(c => String(c[0]));
  const steer = async (f: Fixture, text = "go") => {
    composer(f)!.onChange(text);
    await composer(f)!.onSend();
  };
  const stop = async (f: Fixture) => {
    f.rerender().find(n => n.type === "Pressable" && n.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
    await f.alert.mock.calls.at(-1)![2].find((b: { style: string }) => b.style === "destructive").onPress();
  };
  const live = async (events: Array<{ seq: number }> = [], receipts = true) => {
    const f = fixture("companion", { receipts });
    await page(f, events);
    return f;
  };
  const receipt = (outcome: string, extra: Record<string, unknown> = {}) =>
    signal({ type: "command-receipt", commandId: bodies().at(-1).commandId, outcome, ...extra });

  it("opts into turn and receipt events, sends both ids and says it is waiting", async () => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    expect(urls()[0]).toContain("include=turn%2Ccommand-receipt");
    relayOn();
    await steer(f);
    expect(bodies()).toEqual([{ type: "steer", message: "go", commandId: expect.stringMatching(/^[A-Za-z0-9_-]{8,64}$/), turnId: "turn-1" }]);
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    expect(composer(f)!.value).toBe("");
    expect(f.announce).toHaveBeenLastCalledWith(t("companion.receipt.waiting"));
    // No receipt yet: still "not answered".
    await page(f);
    await page(f);
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
  });

  it("a message counts as open until its answer, or until its silence was said, and not after the session of the person ends", async () => {
    let open = false;
    protocol.watchOpenSteers(on => { open = on; });
    const f = await live();
    relayOn();
    await steer(f);
    expect(open).toBe(true);
    await page(f, [receipt("written")]);
    expect(open).toBe(false);
    relayOn();
    await steer(f, "two");
    expect(open).toBe(true);
    for (let i = 0; i < 8; i++) await page(f);
    expect(f.rerender().length).toBeGreaterThan(0);
    expect(open).toBe(false); // the screen said that no answer came
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f, "three");
    expect(open).toBe(false); // the screen said that the result is not known
    relayOn();
    await steer(f, "four");
    expect(open).toBe(true);
    protocol.dropUnansweredCommands();
    expect(open).toBe(false);
  });

  it("sends no turnId before a turn event named one, or after the turn closed, and a new id per action", async () => {
    const f = await live();
    relayOn();
    await steer(f, "one");
    await page(f, [signal({ type: "turn", turnId: "turn-1" }), signal({ type: "turn", turnId: null })]);
    relayOn();
    await steer(f, "two");
    expect(bodies().map(b => "turnId" in b)).toEqual([false, false]);
    expect(bodies()[0].commandId).not.toBe(bodies()[1].commandId);
  });

  it.each(protocol.COMMAND_OUTCOMES.filter(o => o !== "signalled" && o !== "refused_stale_turn"))("says and announces the %s receipt", async outcome => {
    const f = await live();
    relayOn();
    await steer(f);
    await page(f, [receipt(outcome)]);
    const message = t(`companion.receipt.${outcome}`);
    expect(message).not.toBe(`companion.receipt.${outcome}`);
    expect(shown(f)).toBe(message);
    expect(f.announce).toHaveBeenLastCalledWith(message);
    // Words that were not used are kept, to be changed or sent again on purpose.
    expect(composer(f)!.value).toBe(outcome.startsWith("refused_") ? "go" : "");
  });

  it.each([true, false])("clears the words on a written receipt when the server's answer was lost, unless they were changed (%s)", async changed => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f);
    expect(composer(f)!.value).toBe("go");
    if (changed) composer(f)!.onChange("something else");
    await page(f, [receipt("written")]);
    expect(composer(f)!.value).toBe(changed ? "something else" : "");
    expect(shown(f)).toBe(t("companion.receipt.written"));
  });

  const silence = (words: string) => `${t("companion.receipt.no_answer")} “${words}”`;

  it("says after 8 quiet polls that the computer does not answer; a late receipt still replaces that", async () => {
    const f = await live();
    relayOn();
    await steer(f);
    for (let i = 0; i < 7; i++) await page(f);
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    await page(f);
    expect(shown(f)).toBe(silence("go"));
    expect(f.announce).toHaveBeenLastCalledWith(silence("go"));
    await page(f, [receipt("written")]);
    expect(shown(f)).toBe(t("companion.receipt.written"));
    await page(f);
    expect(shown(f)).toBe(t("companion.receipt.written"));
  });

  it("does not speak of an older message's silence while a Stop is on its way", async () => {
    const f = await live();
    relayOn();
    await steer(f);
    let settle!: () => void;
    fetcher.mockReturnValueOnce(new Promise(resolve => { settle = () => resolve(ok({ success: true })); }));
    const pending = stop(f);
    for (let i = 0; i < 9; i++) await page(f);
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    settle();
    await pending;
  });

  it("typing on does not hide the silence: it is told once, with the words, and the field stays the person's", async () => {
    const f = await live();
    relayOn();
    await steer(f);
    composer(f)!.onChange("next");
    f.alert.mockClear();
    for (let i = 0; i < 20; i++) await page(f);
    expect(alerts(f)).toEqual([silence("go")]);
    expect(composer(f)!.value).toBe("next");
    expect(shown(f)).toBeFalsy();
    expect(bodies()).toHaveLength(1);
  });

  it("each of several unanswered messages is told, a newer one does not take the older one's place", async () => {
    const f = await live();
    for (const words of ["one", "two"]) { relayOn(); await steer(f, words); }
    f.alert.mockClear();
    for (let i = 0; i < 9; i++) await page(f);
    expect(alerts(f)).toEqual([silence("one")]);
    expect(shown(f)).toBe(silence("two"));
    expect(composer(f)!.value).toBe("");
  });

  it("on Android three unanswered messages are three notices, one after the other, also after the screen was left", async () => {
    const native = vi.fn();
    const f = await live();
    f.alert.mockImplementation(alertsInTurn(native, { android: true, app: { currentState: "active", addEventListener: vi.fn() }, owner: () => f.session.userId, onOwner: vi.fn() }));
    for (const words of ["first", "second", "third"]) { relayOn(); await steer(f, words); }
    composer(f)!.onChange("next");
    for (let i = 0; i < 20; i++) await page(f);
    const words = () => native.mock.calls.map(c => c[1]);
    const close = () => native.mock.calls.at(-1)![2][0].onPress();
    expect(words()).toEqual([silence("first")]);
    close();
    expect(words()).toEqual(["first", "second"].map(silence));
    f.unmount();
    close();
    close();
    expect(words()).toEqual(["first", "second", "third"].map(silence));
    expect(composer(f)!.value).toBe("next");
  });

  it("a Stop does not take the silence of the message before it away, nor does that silence replace what is said about the Stop", async () => {
    const f = await live();
    relayOn();
    await steer(f);
    relayOn();
    await stop(f);
    f.alert.mockClear();
    await page(f, [receipt("signalled")]);
    for (let i = 0; i < 24; i++) await page(f);
    expect(alerts(f)).toEqual([silence("go")]);
    expect(shown(f)).toBe(t("companion.receipt.signalled"));
  });

  it("a Stop accepted after the screen was left: its silence stays on screen, the message before it is told beside it", async () => {
    const f = await live();
    relayOn();
    await steer(f);
    let accept!: () => void;
    fetcher.mockImplementationOnce((_url, init) => new Promise(resolve => {
      accept = () => resolve(ok({ success: true, commandId: JSON.parse(String(init!.body)).commandId }));
    }));
    const pending = stop(f);
    f.navigation.blur(); // "open as chat": the screen stays mounted under the chat
    accept();
    await pending;
    f.alert.mockClear();
    const said = new Set<string>();
    for (let i = 0; i < 24; i++) { await page(f); said.add(shown(f)); }
    expect(said).not.toContain(silence("go"));
    expect(alerts(f)).toEqual([silence("go")]);
    expect(shown(f)).toBe(t("companion.receipt.no_answer"));
  });

  it("a Stop on its way when the session ends: afterwards the message before it is still told", async () => {
    const f = await live();
    relayOn();
    await steer(f);
    let refuse!: () => void;
    fetcher.mockReturnValueOnce(new Promise(resolve => { refuse = () => resolve({ ok: false, status: 429, json: async () => ({}) }); }));
    const pending = stop(f);
    await page(f, [], true);
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    refuse();
    await pending;
    expect(shown(f)).toBe(silence("go"));
  });

  it("leaving the screen does not hide the silence: it is told, once, after coming back", async () => {
    const left = await live();
    relayOn();
    await steer(left);
    await page(left);
    left.unmount();
    const back = fixture("companion", { receipts: true });
    for (let i = 0; i < 8; i++) await page(back);
    expect(shown(back)).toBe(silence("go"));
    back.unmount();
    const again = fixture("companion", { receipts: true });
    for (let i = 0; i < 9; i++) await page(again);
    expect(shown(again)).toBeFalsy();
    expect(again.alert).not.toHaveBeenCalled();
  });

  it("two messages whose silence is due at once after coming back are both named", async () => {
    const left = await live();
    for (const words of ["one", "two"]) { relayOn(); await steer(left, words); }
    left.unmount();
    const back = fixture("companion", { receipts: true });
    for (let i = 0; i < 9; i++) await page(back);
    expect(alerts(back)).toEqual([silence("one")]);
    expect(shown(back)).toBe(silence("two"));
  });

  it.each(["ended", "gone"])("a session that is %s before the message was answered: its words are named", async how => {
    const f = await live();
    relayOn();
    await steer(f);
    f.alert.mockClear();
    if (how === "ended") await page(f, [], true);
    else {
      fetcher.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) });
      await f.load();
    }
    if (how === "ended") expect(shown(f)).toBe(silence("go"));
    else expect(alerts(f)).toEqual([silence("go")]);
  });

  it.each(["ended", "gone"])("a session that is %s while the message is on its way, which the relay then takes: its words are named", async how => {
    const f = await live();
    let accept!: () => void;
    fetcher.mockImplementationOnce((_url, init) => new Promise(resolve => {
      accept = () => resolve(ok({ success: true, commandId: JSON.parse(String(init!.body)).commandId }));
    }));
    const sending = steer(f);
    await vi.waitFor(() => expect(bodies()).toHaveLength(1));
    f.alert.mockClear();
    if (how === "ended") await page(f, [], true);
    else {
      fetcher.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) });
      await f.load();
    }
    accept();
    await sending;
    if (how === "ended") expect(shown(f)).toBe(silence("go"));
    else expect(alerts(f)).toEqual([silence("go")]);
  });

  it("a refusal that comes after the silence still says so, and names only its own words", async () => {
    const f = await live();
    for (const words of ["one", "two"]) { relayOn(); await steer(f, words); }
    for (let i = 0; i < 9; i++) await page(f);
    await page(f, [receipt("refused_expired")]);
    expect(shown(f)).toBe(t("companion.receipt.refused_expired"));
    expect(composer(f)!.value).toBe("two");
  });

  it("keeps the text after a stale turn and sends it again only on purpose, as a new command", async () => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    relayOn();
    await steer(f, "keep me");
    await page(f, [signal({ type: "turn", turnId: "turn-2" }), receipt("refused_stale_turn", { turnId: "turn-2" })]);
    expect(shown(f)).toBe(t("companion.receipt.refused_stale_turn"));
    expect(composer(f)!.value).toBe("keep me");
    expect(bodies()).toHaveLength(1);
    relayOn();
    await composer(f)!.onSend();
    expect(bodies()[1]).toMatchObject({ message: "keep me", turnId: "turn-2" });
    expect(bodies()[1].commandId).not.toBe(bodies()[0].commandId);
  });

  it("keeps the text when the stale receipt arrives before the server answer", async () => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    let answer!: () => void;
    fetcher.mockImplementationOnce((_url: string, init: { body: string }) => new Promise(resolve => {
      answer = () => resolve(ok({ success: true, commandId: JSON.parse(init.body).commandId, duplicate: false }));
    }));
    composer(f)!.onChange("keep me");
    const sending = composer(f)!.onSend();
    await page(f, [receipt("refused_stale_turn")]);
    answer();
    await sending;
    expect(shown(f)).toBe(t("companion.receipt.refused_stale_turn"));
    expect(composer(f)!.value).toBe("keep me");
  });

  it.each(["no answer", "503"])("reuses the whole command for an immediate retry in the same turn after %s", async failure => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    if (failure === "503") fetcher.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: "unconfirmed" }) });
    else fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f);
    if (failure === "no answer") expect(shown(f)).toBe(t("companion.commandUnknown"));
    await page(f, [signal({ type: "turn", turnId: "turn-1" })]);
    relayOn();
    await composer(f)!.onSend();
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1]).toEqual(bodies()[0]);
  });

  it("says that the queue is full and keeps the words and their id for another try", async () => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    fetcher.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: "Server sentence.", code: "RELAY_QUEUE_FULL" }) });
    await steer(f);
    expect(shown(f)).toBe(t("companion.queueFull"));
    expect(composer(f)!.value).toBe("go");
    await page(f, [signal({ type: "turn", turnId: "turn-1" })]);
    relayOn();
    await composer(f)!.onSend();
    expect(bodies()[1]).toEqual(bodies()[0]);
  });

  const later = (ms: number) => { const at = Date.now() + ms; return vi.spyOn(Date, "now").mockImplementation(() => at); };

  it("the words left in the field stay that command: much later, after the turn moved on, and when the server refuses the repeat", async () => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f, "yes");
    // The turn may be the one that this very message opened.
    await page(f, [signal({ type: "turn", turnId: "turn-2" })]);
    const clock = later(10 * 60_000);
    fetcher.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({ error: "too many" }) });
    await composer(f)!.onSend();
    clock.mockRestore();
    relayOn();
    await composer(f)!.onSend();
    expect(bodies()).toHaveLength(3);
    expect(bodies()[1]).toEqual(bodies()[0]);
    expect(bodies()[2]).toEqual(bodies()[0]);
  });

  it("a message the server refused at once was never sent: the next try is a new command", async () => {
    const f = await live();
    fetcher.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ error: "refused" }) });
    await steer(f, "yes");
    relayOn();
    await composer(f)!.onSend();
    expect(new Set(bodies().map(b => b.commandId)).size).toBe(2);
  });

  it.each([["the field was emptied", ""], ["all of it was typed over", "c"]])("the same words typed anew are a new command, also at once: %s", async (_name, first) => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f, "continue");
    composer(f)!.onChange(first);
    relayOn();
    await steer(f, "continue");
    expect(new Set(bodies().map(b => b.commandId)).size).toBe(2);
  });

  it("a change that is taken back leaves the message what it was", async () => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f, "continue");
    composer(f)!.onChange("continue please");
    relayOn();
    await steer(f, "continue");
    expect(bodies()[1]).toEqual(bodies()[0]);
  });

  it("saying no to the offline question leaves the message what it was", async () => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f, "continue");
    setOfflineModeAccessor(() => true);
    native.alert.mockClear();
    const asked = composer(f)!.onSend();
    await vi.waitFor(() => expect(native.alert).toHaveBeenCalledTimes(1));
    native.alert.mock.calls[0]![2][0].onPress();
    await asked;
    setOfflineModeAccessor(null);
    expect(bodies()).toHaveLength(1);
    relayOn();
    await composer(f)!.onSend();
    expect(bodies()[1]).toEqual(bodies()[0]);
    // The first one's receipt still finds its words.
    await page(f, [receipt("written")]);
    expect(composer(f)!.value).toBe("");
  });

  it("only the very same words are that command, and a Stop is always new", () => {
    const held = { type: "steer" as const, message: "yes", commandId: "m-first-send", turnId: "turn-1" };
    expect(protocol.trackedCommand({ type: "steer", message: "yes" }, "turn-2", held)).toBe(held);
    expect(protocol.trackedCommand({ type: "steer", message: "no" }, "turn-1", held).commandId).not.toBe(held.commandId);
    expect(protocol.trackedCommand({ type: "steer", message: "yes" }, "turn-1", null).commandId).not.toBe(held.commandId);
    expect(protocol.trackedCommand({ type: "kill" }, null, held).commandId).not.toBe(held.commandId);
  });

  it("says that the words were already sent when the server knows the command", async () => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f, "yes");
    fetcher.mockImplementationOnce(async (_url: string, init: { body: string }) =>
      ok({ success: true, commandId: JSON.parse(init.body).commandId, duplicate: true }));
    await composer(f)!.onSend();
    expect(shown(f)).toBe(t("companion.receipt.duplicate"));
    expect(f.announce).toHaveBeenLastCalledWith(t("companion.receipt.duplicate"));
  });

  it("gives every Stop tap a new id, also after an unconfirmed one", async () => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await stop(f);
    relayOn();
    await stop(f);
    expect(bodies().map(b => b.type)).toEqual(["kill", "kill"]);
    expect(bodies()[1].commandId).not.toBe(bodies()[0].commandId);
  });

  it.each([true, false])("sends a Stop while a steer is still on its way (receipts %s)", async receipts => {
    const f = await live([], receipts);
    let finish!: (value: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    composer(f)!.onChange("go");
    const sending = composer(f)!.onSend();
    relayOn();
    await stop(f);
    expect(bodies().map(b => b.type)).toEqual(["steer", "kill"]);
    finish(ok({ success: true }));
    await sending;
  });

  it("sends a confirmed Stop although a poll failed while the question was open", async () => {
    const f = await live();
    f.rerender().find(n => n.type === "Pressable" && n.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await f.load();
    relayOn();
    await f.alert.mock.calls.at(-1)![2].find((b: { style: string }) => b.style === "destructive").onPress();
    expect(bodies().map(b => b.type)).toEqual(["kill"]);
  });

  const stopButton = (f: Fixture) => f.rerender().find(n => n.props?.accessibilityLabel === t("companion.kill"))!;
  /** Opens the Stop question; the returned function answers it with Stop. */
  const askStop = (f: Fixture) => {
    stopButton(f).props.onPress();
    const confirm = f.alert.mock.calls.at(-1)![2].find((b: { style: string }) => b.style === "destructive").onPress as () => Promise<void>;
    f.alert.mockClear();
    return confirm;
  };
  const held = () => {
    let settle!: { resolve: (value: unknown) => void; reject: (error: unknown) => void };
    fetcher.mockImplementationOnce(() => new Promise((resolve, reject) => { settle = { resolve, reject }; }));
    return { resolve: (value: unknown) => settle.resolve(value), reject: (error: unknown) => settle.reject(error) };
  };
  const failPoll = async (f: Fixture) => {
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await f.load();
  };
  const answer = (status: number) => ({ ok: false, status, json: async () => ({}) });
  const alerts = (f: Fixture) => f.alert.mock.calls.map(c => c[1]);

  describe.each([true, false])("a Stop is never lost without a word (receipts %s)", receipts => {
    it.each(["timeout", "503"])("a poll fails while it is on its way, then %s: stays busy, then says so", async failure => {
      const f = await live([], receipts);
      const confirm = askStop(f), reply = held(), pending = confirm();
      await failPoll(f);
      expect(stopButton(f).props.accessibilityState).toEqual({ busy: true, disabled: true });
      if (failure === "503") reply.resolve(answer(503));
      else reply.reject(new TypeError("synthetic disconnect"));
      await pending;
      expect(alerts(f)).toEqual([failure === "503" ? errorMessage({ status: 503 }) : t("companion.commandUnknown")]);
      expect(stopButton(f).props.accessibilityState).toEqual({ busy: false, disabled: false });
    });

    it("a poll fails while it is on its way, then 401: it is sent again after the refresh", async () => {
      const f = await live([], receipts);
      setAuthSessionAccessor(() => ({ ...f.session }));
      const confirm = askStop(f), reply = held(), pending = confirm();
      await failPoll(f);
      setApiRefreshHook(async () => f.session.token = "rotated");
      fetcher.mockResolvedValueOnce(ok({ success: true }));
      reply.resolve(answer(401));
      await pending;
      expect(bodies().map(b => b.type)).toEqual(["kill", "kill"]);
      expect(f.alert).not.toHaveBeenCalled();
      expect(shown(f)).toBe(t("companion.commandRequested"));
    });

    it.each(["left the screen", "closed the screen", "lost access"])("says so when the person %s meanwhile", async change => {
      const f = await live([], receipts);
      const confirm = askStop(f), reply = held(), pending = confirm();
      if (change === "left the screen") f.navigation.blur();
      if (change === "closed the screen") f.unmount();
      if (change === "lost access") {
        fetcher.mockResolvedValueOnce(answer(404));
        await f.load();
      }
      reply.reject(new TypeError("synthetic disconnect"));
      await pending;
      expect(alerts(f)).toEqual([t("companion.commandUnknown")]);
    });

    it("says that it was not sent when leaving kept it from being repeated after a refresh", async () => {
      const f = await live([], receipts);
      setAuthSessionAccessor(() => ({ ...f.session }));
      const confirm = askStop(f), reply = held(), pending = confirm();
      setApiRefreshHook(async () => { f.navigation.blur(); return f.session.token = "rotated"; });
      reply.resolve(answer(401));
      await pending;
      expect(bodies()).toHaveLength(1);
      expect(alerts(f)).toEqual([t("companion.stopNotSent")]);
    });

    it("says that it was not sent when the question is answered after leaving, and nothing after sign-out", async () => {
      const f = await live([], receipts);
      const confirm = askStop(f);
      f.navigation.blur();
      await confirm();
      expect(alerts(f)).toEqual([t("companion.stopNotSent")]);
      f.session.generation++;
      await confirm();
      expect(f.alert).toHaveBeenCalledOnce();
      expect(bodies()).toEqual([]);
    });

    it("sends a Stop confirmed after the access token was refreshed, with the new one", async () => {
      const f = await live([], receipts);
      const confirm = askStop(f);
      f.session.token = "rotated";
      fetcher.mockResolvedValueOnce(ok({ success: true }));
      await confirm();
      expect(bodies().map(b => b.type)).toEqual(["kill"]);
      expect(JSON.stringify(fetcher.mock.calls.at(-1)![1].headers)).toContain("rotated");
    });

    it.each(["timeout", "404"])("says nothing about a failed Stop (%s) once the session is over, and keeps the feed", async failure => {
      const f = await live([event(++seq)], receipts);
      const confirm = askStop(f), reply = held(), pending = confirm();
      await page(f, [], true);
      if (failure === "404") reply.resolve(answer(404));
      else reply.reject(new TypeError("synthetic disconnect"));
      await pending;
      expect(f.alert).not.toHaveBeenCalled();
      expect(f.rerender().filter(n => n.type === "EventRow")).toHaveLength(1);
    });

    it.each([true, false])("never says that a Stop was not sent on a 404: an earlier one may have ended the session (left: %s)", async left => {
      const f = await live([], receipts);
      const confirm = askStop(f), reply = held(), pending = confirm();
      if (left) f.navigation.blur();
      reply.resolve(answer(404));
      await pending;
      expect(alerts(f)).toEqual([t("companion.commandUnknown")]);
    });

    it.each(["companion", "daemon"] as const)("holds other commands back also after the session was reopened as %s", async screen => {
      const first = await live([], receipts);
      const confirm = askStop(first), reply = held(), pending = confirm();
      first.unmount();
      if (screen === "companion") {
        const again = await live([], receipts);
        expect(composer(again)!.busy).toBe(true);
        await steer(again);
        expect(bodies().map(b => b.type)).toEqual(["kill"]);
        reply.resolve(ok({ success: true }));
        await pending;
        fetcher.mockResolvedValueOnce(ok({ success: true }));
        await steer(again);
        expect(bodies().map(b => b.type)).toEqual(["kill", "steer"]);
      } else {
        const key = protocol.companionScopeKey(first.session, "fixture-session");
        expect(protocol.stopsOnTheWay.has(key)).toBe(true);
        reply.resolve(ok({ success: true }));
        await pending;
        expect(protocol.stopsOnTheWay.has(key)).toBe(false);
      }
    });

    it("an older message's 404 that comes before the answer to the Stop does not close the session view", async () => {
      const f = await live([event(++seq)], receipts);
      composer(f)!.onChange("go");
      const first = held(), sending = composer(f)!.onSend();
      const reply = held(), pending = askStop(f)();
      first.resolve(answer(404));
      await sending;
      expect(f.rerender().filter(n => n.type === "EventRow")).toHaveLength(1);
      reply.resolve(ok({ success: true }));
      await pending;
      expect(shown(f)).toBe(t("companion.commandRequested"));
    });

    it("speaks of the Stop, not of the sign-in, when it is refused with 401", async () => {
      const f = await live([], receipts);
      fetcher.mockResolvedValueOnce(answer(401));
      await askStop(f)();
      expect(alerts(f)).toEqual([t("companion.stopNotSent")]);
    });

    it("says that the result is unknown when an unconfirmed answer comes after leaving", async () => {
      const f = await live([], receipts);
      const reply = held(), pending = askStop(f)();
      f.unmount();
      reply.resolve(ok({}));
      await pending;
      expect(alerts(f)).toEqual([t("companion.commandUnknown")]);
    });

    it.each(["accepted", "404"])("an older message whose answer comes last (%s) does not replace what was said about the Stop", async late => {
      const f = await live([event(++seq)], receipts);
      composer(f)!.onChange("go");
      const first = held(), sending = composer(f)!.onSend();
      fetcher.mockResolvedValueOnce(ok({ success: true }));
      await askStop(f)();
      f.announce.mockClear();
      first.resolve(late === "404" ? answer(404) : ok({ success: true }));
      await sending;
      expect(shown(f)).toBe(t("companion.commandRequested"));
      expect(f.announce).not.toHaveBeenCalled();
      expect(composer(f)!.value).toBe(late === "404" ? "go" : "");
      expect(f.rerender().filter(n => n.type === "EventRow")).toHaveLength(1);
    });

    it("sends neither a message nor a decision while it is on its way, then both again", async () => {
      const f = await live([signal({ type: "approval-request", actionId: "a1", dialogText: "Synthetic" })], receipts);
      composer(f)!.onChange("go");
      const confirm = askStop(f), reply = held(), pending = confirm();
      const row = () => f.rerender().find(n => n.type === "EventRow")!.props;
      expect(composer(f)!.busy).toBe(true);
      await composer(f)!.onSend();
      await row().onDecide("a1", true);
      await row().onDecide("a1", false);
      expect(bodies().map(b => b.type)).toEqual(["kill"]);
      expect(composer(f)!.value).toBe("go");
      reply.resolve(ok({ success: true }));
      await pending;
      expect(composer(f)!.busy).toBe(false);
      fetcher.mockResolvedValue(ok({ success: true }));
      await row().onDecide("a1", true);
      await composer(f)!.onSend();
      expect(bodies().map(b => b.type)).toEqual(["kill", "approve", "steer"]);
    });

    it("does not repeat an older message after a refresh while it is on its way, and keeps the words", async () => {
      const f = await live([], receipts);
      setAuthSessionAccessor(() => ({ ...f.session }));
      composer(f)!.onChange("go");
      const first = held(), sending = composer(f)!.onSend();
      const confirm = askStop(f), reply = held(), pending = confirm();
      setApiRefreshHook(async () => f.session.token = "rotated");
      first.resolve(answer(401));
      await sending;
      expect(bodies().map(b => b.type)).toEqual(["steer", "kill"]);
      reply.resolve(ok({ success: true }));
      await pending;
      expect(composer(f)!.value).toBe("go");
      expect(shown(f)).toBe(t("companion.commandRequested"));
    });
  });

  it.each([["a daemon chat", { surface: "cli" as const, label: "Braavo chat · mac" }], ["the desktop", { surface: "desktop" as const }]])("%s answers like the command line", async (_, session) => {
    const f = fixture("companion", { receipts: true });
    vi.mocked(api.listRelaySessions).mockResolvedValue({ sessions: [{ sessionId: "fixture-session", ...session, status: "active", createdAt: "2026-10-16T00:00:00Z" }] });
    await page(f, [signal({ type: "turn", turnId: "turn-1" })]);
    await page(f);
    expect(urls().at(-1)).toContain("include=turn%2Ccommand-receipt");
    relayOn();
    await steer(f);
    expect(bodies()).toEqual([{ type: "steer", message: "go", commandId: expect.any(String), turnId: "turn-1" }]);
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    await page(f, [receipt("refused_busy")]);
    expect(shown(f)).toBe(t("companion.receipt.refused_busy"));
    expect(composer(f)!.value).toBe("go");
    relayOn();
    await stop(f);
    await page(f, [receipt("signalled")]);
    // The signal went out. Nothing here says that it ended.
    expect(shown(f)).toBe(t("companion.receipt.signalled"));
  });

  it("keeps the message of a newer command when an older receipt arrives late", async () => {
    const f = await live();
    relayOn();
    await steer(f, "one");
    relayOn();
    await steer(f, "two");
    const [one, two] = bodies().map(b => b.commandId);
    const late = (commandId: string, outcome: string) => page(f, [signal({ type: "command-receipt", commandId, outcome })]);
    await late(one, "refused_busy");
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    expect(f.announce).not.toHaveBeenCalledWith(t("companion.receipt.refused_busy"));
    await late(two, "written");
    expect(shown(f)).toBe(t("companion.receipt.written"));
  });

  it.each([[["one", "two", "three"], ""], [["one"], "a new draft"], [["one", "two"], "a new draft"]])("a refusal names the words that found no room in the field (%j, draft %j)", async (sent, draft) => {
    const f = await live();
    for (const words of sent) { relayOn(); await steer(f, words); }
    if (draft) composer(f)!.onChange(draft);
    await page(f, bodies().map(b => signal({ type: "command-receipt", commandId: b.commandId, outcome: "refused_expired" })));
    expect(composer(f)!.value).toBe(draft || "one");
    expect(shown(f)).toBe(`${t("companion.receipt.refused_expired")} ${(draft ? sent : sent.slice(1)).map(w => `“${w}”`).join(" ")}`);
    composer(f)!.onChange("next");
    expect(shown(f)).toBeFalsy();
  });

  it("still shows a steer's receipt when a later Stop could not be sent", async () => {
    const f = await live();
    relayOn();
    await steer(f);
    const steerId = bodies()[0].commandId;
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await stop(f);
    await page(f, [signal({ type: "command-receipt", commandId: steerId, outcome: "written" })]);
    expect(shown(f)).toBe(t("companion.receipt.written"));
  });

  it("holds the next steer until the computer answered, then names the turn the first one opened", async () => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    relayOn();
    await steer(f, "one");
    await steer(f, "two");
    expect(bodies()).toHaveLength(1);
    expect(composer(f)!.busy).toBe(true);
    expect(composer(f)!.value).toBe("two");
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    // The receipt can be posted before the turn event: it names the current turn too.
    await page(f, [receipt("written", { turnId: "turn-2" })]);
    expect(composer(f)!.busy).toBe(false);
    relayOn();
    await composer(f)!.onSend();
    expect(bodies()[1]).toMatchObject({ message: "two", turnId: "turn-2" });
  });

  it("does not let a receipt take back a newer turn event", async () => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    relayOn();
    await steer(f, "one");
    await page(f, [signal({ type: "turn", turnId: "turn-3" }), receipt("written", { turnId: "turn-2" })]);
    relayOn();
    await steer(f, "two");
    expect(bodies()[1].turnId).toBe("turn-3");
  });

  it("allows the next steer after a bounded wait without an answer, still for the turn it knows; Stop never waits", async () => {
    const f = await live([signal({ type: "turn", turnId: "turn-1" })]);
    relayOn();
    await steer(f, "one");
    for (let i = 0; i < 4; i++) {
      expect(composer(f)!.busy).toBe(true);
      await page(f);
    }
    expect(composer(f)!.busy).toBe(false);
    relayOn();
    await steer(f, "two");
    expect(bodies()[1]).toMatchObject({ message: "two", turnId: "turn-1" });
    expect(composer(f)!.busy).toBe(true);
    relayOn();
    await stop(f);
    expect(bodies()[2].type).toBe("kill");
  });

  it("says the Stop was sent once the computer says so, polling on although the session ended", async () => {
    const f = await live();
    relayOn();
    await stop(f);
    expect(bodies()).toEqual([{ type: "kill", commandId: expect.any(String) }]);
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    await page(f, [], true);
    f.rerender();
    expect(f.pollEnabled()).toBe(true);
    await page(f, [receipt("signalled")], true);
    expect(shown(f)).toBe(t("companion.receipt.signalled"));
    expect(f.announce).toHaveBeenLastCalledWith(t("companion.receipt.signalled"));
    // What the computer could not confirm comes after its receipt, before its own "ended".
    f.rerender();
    expect(f.pollEnabled()).toBe(true);
    await page(f, [signal({ type: "audit", summary: "ended by force" }), signal({ type: "status", state: "ended" })], true);
    expect(f.rerender().filter(n => n.type === "EventRow").map(n => n.props.event.summary)).toContain("ended by force");
    expect(f.pollEnabled()).toBe(false);
  });

  it.each(["signalled", "refused_not_running"])("after a Stop's receipt (%s) an ended session is read on only for what may still follow, and not for ever", async outcome => {
    const f = await live();
    relayOn();
    await stop(f);
    await page(f, [receipt(outcome)], true);
    for (let i = 0; i < 11; i++) { // the receipt's own poll counts too
      f.rerender();
      expect(f.pollEnabled()).toBe(outcome === "signalled");
      if (outcome !== "signalled") break;
      await page(f, [], true);
    }
    f.rerender();
    expect(f.pollEnabled()).toBe(false);
    expect(shown(f)).toBe(t(`companion.receipt.${outcome}`));
  });

  it("a refusal that comes after leaving the screen still finds its words, for this account only", async () => {
    const left = await live();
    relayOn();
    await steer(left, "one");
    const refused = receipt("refused_expired");
    left.unmount();
    const back = await live([refused]);
    expect(composer(back)!.value).toBe("one");
    expect(shown(back)).toBe(t("companion.receipt.refused_expired"));
    relayOn();
    await steer(back, "two");
    const theirs = receipt("refused_expired");
    back.unmount();
    const other = fixture("companion", { receipts: true, generation: 2 });
    await page(other, [theirs]);
    expect(composer(other)!.value).toBe("");
    expect(shown(other)).toBeFalsy();
  });

  it("the same words after a Stop are a new command", async () => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f);
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await stop(f);
    relayOn();
    await steer(f);
    const [first, , again] = bodies();
    expect(again).toMatchObject({ type: "steer", message: "go" });
    expect(again.commandId).not.toBe(first.commandId);
  });

  it("stops polling an ended session after a bounded wait for the Stop receipt", async () => {
    const f = await live();
    relayOn();
    await stop(f);
    for (let i = 0; i < 8; i++) await page(f, [], true);
    f.rerender();
    expect(f.pollEnabled()).toBe(false);
    expect(shown(f)).toBe(t("companion.receipt.no_answer"));
  });

  it("a Stop nobody answered is still said to be unanswered after leaving the screen, although the server calls the session ended", async () => {
    const left = await live();
    relayOn();
    await stop(left);
    left.unmount();
    const back = fixture("companion", { receipts: true });
    for (let i = 0; i < 8; i++) { back.rerender(); expect(back.pollEnabled()).toBe(true); await page(back, [], true); }
    back.rerender();
    expect(back.pollEnabled()).toBe(false);
    expect(shown(back)).toBe(t("companion.receipt.no_answer"));
  });

  it("a Stop nobody answered is told once: opened again there is no new wait and no red line, and a late answer still counts", async () => {
    const left = await live();
    relayOn();
    await stop(left);
    const late = receipt("signalled");
    for (let i = 0; i < 8; i++) await page(left);
    expect(shown(left)).toBe(t("companion.receipt.no_answer"));
    left.unmount();
    const back = fixture("companion", { receipts: true });
    await page(back, [], true);
    back.rerender();
    expect(back.pollEnabled()).toBe(false);
    for (let i = 0; i < 9; i++) await page(back);
    expect(shown(back)).toBeFalsy();
    await page(back, [late]);
    expect(shown(back)).toBe(t("companion.receipt.signalled"));
  });

  it("typing, or a newer message, does not hide that a Stop was not answered", async () => {
    const f = await live();
    relayOn();
    await stop(f);
    composer(f)!.onChange("next");
    for (let i = 0; i < 8; i++) await page(f);
    expect(shown(f)).toBe(t("companion.receipt.no_answer"));
    relayOn();
    await stop(f);
    relayOn();
    await steer(f, "next");
    await page(f, [receipt("written")]);
    expect(shown(f)).toBe(t("companion.receipt.written"));
    for (let i = 0; i < 8; i++) await page(f);
    expect(shown(f)).toBe(t("relayChat.stopUnknown"));
  });

  /** Sends the words and leaves the server's answer open. */
  const slow = async (f: Fixture, message: string) => {
    let reject!: (e: unknown) => void;
    fetcher.mockReturnValueOnce(new Promise((_, no) => { reject = no; }));
    const done = steer(f, message);
    await vi.waitFor(() => expect(bodies().at(-1)?.message).toBe(message));
    return async () => { reject(new TypeError("synthetic disconnect")); await done; };
  };

  it.each([true, false])("a message whose sending fails after the field was used for something else is named (receipts %s)", async receipts => {
    const f = await live([], receipts);
    const fail = await slow(f, "first words");
    composer(f)!.onChange("next");
    f.alert.mockClear();
    await fail();
    expect(f.alert.mock.calls.map(c => c[1])).toEqual([`${t("companion.commandUnknown")} “first words”`]);
    expect(composer(f)!.value).toBe("next");
  });

  it.each([[403, "go", []], [404, "go", []], [403, "next", ["next"]]] as const)("a message refused with %i takes the field away: its words are named, with the chat (field %s)", async (status, field, others) => {
    const f = await live();
    let refuse!: () => void;
    fetcher.mockReturnValueOnce(new Promise(resolve => { refuse = () => resolve({ ok: false, status, json: async () => ({}) }); }));
    const sending = steer(f, "go");
    await vi.waitFor(() => expect(bodies()).toHaveLength(1));
    if (field !== "go") composer(f)!.onChange(field);
    f.alert.mockClear();
    refuse();
    await sending;
    expect(composer(f)).toBeUndefined();
    expect(f.alert.mock.calls).toEqual(["go", ...others].map(words => [t("companion.surfaceCli"), expect.stringContaining(`“${words}”`)]));
  });

  it("a session that is refused while nothing is sent names the words in its field once", async () => {
    const f = await live();
    composer(f)!.onChange("half a thought");
    f.rerender();
    f.alert.mockClear();
    fetcher.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) });
    await f.load();
    await f.load();
    expect(f.alert.mock.calls.map(c => c[1])).toEqual([expect.stringContaining("“half a thought”")]);
  });

  it("a message whose sending fails after the screen was left is named", async () => {
    const f = await live();
    const fail = await slow(f, "first words");
    f.alert.mockClear();
    f.unmount();
    await fail();
    expect(f.alert.mock.calls.map(c => c[1])).toEqual([`${t("companion.commandUnknown")} “first words”`]);
  });

  it("the same words typed anew while the first were still on their way are a new command", async () => {
    const f = await live();
    const fail = await slow(f, "continue");
    composer(f)!.onChange("");
    composer(f)!.onChange("continue");
    await fail();
    relayOn();
    await steer(f, "continue");
    expect(new Set(bodies().map(b => b.commandId)).size).toBe(2);
  });

  it("an older message refused late is named although a newer one is on screen and the field is in use", async () => {
    const f = await live();
    for (const words of ["one", "two"]) { relayOn(); await steer(f, words); }
    const [one, two] = bodies().map(b => b.commandId);
    composer(f)!.onChange("three");
    f.alert.mockClear();
    await page(f, [signal({ type: "command-receipt", commandId: one, outcome: "refused_not_taken" })]);
    await page(f, [signal({ type: "command-receipt", commandId: two, outcome: "written" })]);
    expect(f.alert.mock.calls.map(c => c[1])).toEqual([`${t("companion.receipt.refused_not_taken")} “one”`]);
    expect(shown(f)).toBe(t("companion.receipt.written"));
  });

  it("the silence of a message sent after a Stop is said too, after that of the Stop", async () => {
    const f = await live();
    relayOn();
    await stop(f);
    for (let i = 0; i < 4; i++) await page(f);
    relayOn();
    await steer(f, "after it");
    for (let i = 0; i < 4; i++) await page(f);
    expect(shown(f)).toBe(t("relayChat.stopUnknown"));
    for (let i = 0; i < 8; i++) await page(f);
    expect(shown(f)).toBe(silence("after it"));
  });

  it("a Stop and a message sent right after each other: both silences are said", async () => {
    const f = await live();
    relayOn();
    await stop(f);
    relayOn();
    await steer(f, "after it");
    for (let i = 0; i < 8; i++) await page(f);
    expect(shown(f)).toBe(t("relayChat.stopUnknown"));
    for (let i = 0; i < 8; i++) await page(f);
    expect(shown(f)).toBe(silence("after it"));
  });

  it("a Stop that was refused does not take the silence of the message before it away", async () => {
    const f = await live();
    relayOn();
    await steer(f, "before it");
    fetcher.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) });
    await stop(f);
    for (let i = 0; i < 9; i++) await page(f);
    expect(shown(f)).toBe(silence("before it"));
  });

  it("a message that gets no answer while a refused Stop is on its way stays that message", async () => {
    const f = await live();
    const fail = await slow(f, "go");
    let refuse!: () => void;
    fetcher.mockReturnValueOnce(new Promise(resolve => { refuse = () => resolve({ ok: false, status: 429, json: async () => ({}) }); }));
    const stopping = stop(f);
    await vi.waitFor(() => expect(bodies()).toHaveLength(2));
    await fail();
    refuse();
    await stopping;
    relayOn();
    await steer(f, "go");
    expect(bodies()[2].commandId).toBe(bodies()[0].commandId);
  });

  it("a message the server no longer takes because a Stop ended the session is named when the field was used again", async () => {
    const f = await live();
    let gone!: () => void;
    fetcher.mockReturnValueOnce(new Promise(resolve => { gone = () => resolve({ ok: false, status: 404, json: async () => ({}) }); }));
    const sending = steer(f, "first words");
    await vi.waitFor(() => expect(bodies()).toHaveLength(1));
    composer(f)!.onChange("next");
    relayOn();
    await stop(f);
    f.alert.mockClear();
    gone();
    await sending;
    expect(f.alert.mock.calls.map(c => String(c[1]))).toEqual([expect.stringContaining("“first words”")]);
  });

  it("a second Stop on its way while the first one's wait ends: its own silence is said as well", async () => {
    const f = await live();
    relayOn();
    await stop(f);
    for (let i = 0; i < 7; i++) await page(f);
    let accept!: () => void;
    fetcher.mockImplementationOnce((_url, init) => new Promise(resolve => {
      accept = () => resolve(ok({ success: true, commandId: JSON.parse(String(init!.body)).commandId }));
    }));
    const second = stop(f);
    await page(f);
    expect(shown(f)).toBe(t("companion.receipt.no_answer"));
    accept();
    await second;
    expect(shown(f)).toBe(t("companion.receipt.waiting"));
    for (let i = 0; i < 8; i++) await page(f);
    expect(shown(f)).toBe(t("companion.receipt.no_answer"));
  });

  it("an answered Stop also settles the earlier one whose sending got no answer", async () => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await stop(f);
    relayOn();
    await stop(f);
    await page(f, [receipt("signalled")]);
    for (let i = 0; i < 14; i++) await page(f);
    expect(shown(f)).toBe(t("companion.receipt.signalled"));
  });

  it("a Stop that was refused leaves no wait behind, and the unanswered message in the field stays that message", async () => {
    const f = await live();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await steer(f, "go");
    fetcher.mockResolvedValueOnce(new Response("{}", { status: 429 }));
    await stop(f);
    relayOn();
    await steer(f, "go");
    const steers = bodies().filter(b => b.type === "steer").map(b => b.commandId);
    expect(steers).toEqual([steers[0], steers[0]]);
    f.unmount();
    const back = fixture("companion", { receipts: true });
    for (let i = 0; i < 9; i++) await page(back);
    expect(shown(back)).toBe(silence("go")); // the message only, nothing about the Stop
  });

  it("a message the computer certainly did not take comes back, and is not said to have maybe run", async () => {
    const f = await live();
    relayOn();
    await steer(f, "keep me");
    expect(composer(f)!.value).toBe("");
    await page(f, [receipt("refused_not_taken")]);
    expect(composer(f)!.value).toBe("keep me");
    expect(shown(f)).toBe(t("companion.receipt.refused_not_taken"));
  });

  it("keeps today's text when the server switch is off", async () => {
    const f = await live();
    fetcher.mockResolvedValueOnce(ok({ success: true }));
    await steer(f);
    expect(shown(f)).toBe(t("companion.commandRequested"));
    expect(composer(f)!.value).toBe("");
  });

  it.each(["cli", "desktop"] as const)("flag off, %s: request bodies are unchanged and nothing opts in", async surface => {
    const f = fixture("companion", { receipts: false });
    vi.mocked(api.listRelaySessions).mockResolvedValue({ sessions: [{ sessionId: "fixture-session", surface, status: "active", createdAt: "2026-10-16T00:00:00Z" }] });
    await page(f, [signal({ type: "turn", turnId: "turn-1" })]);
    await page(f, [signal({ type: "turn", turnId: "turn-1" })]);
    fetcher.mockResolvedValueOnce(ok({ success: true }));
    await steer(f);
    fetcher.mockResolvedValueOnce(ok({ success: true }));
    await stop(f);
    expect(fetcher.mock.calls.filter(c => c[1]?.method === "POST").map(c => c[1].body)).toEqual([
      '{"type":"steer","message":"go"}', '{"type":"kill"}',
    ]);
    expect(urls().join()).not.toContain("include");
    expect(shown(f)).toBe(t("companion.commandRequested"));
  });

  it.each(SUPPORTED_LOCALES)("%s: write_failed does not claim that nothing was delivered", locale => {
    setLocale(locale, { persist: false });
    const refused = t("companion.receipt.refused_busy").split(/\s*[:：]/)[0]!;
    for (const outcome of protocol.COMMAND_OUTCOMES) {
      if (outcome.startsWith("refused_")) expect(t(`companion.receipt.${outcome}`).startsWith(refused)).toBe(true);
    }
    expect(t("companion.receipt.write_failed").startsWith(refused)).toBe(false);
  });

  it.each(SUPPORTED_LOCALES)("%s: every receipt text is present", locale => {
    setLocale(locale, { persist: false });
    const keys = ["waiting", "duplicate", "no_answer", ...protocol.COMMAND_OUTCOMES].map(k => `companion.receipt.${k}`);
    expect(new Set(keys.map(k => t(k))).size).toBe(keys.length);
    for (const key of keys) expect(t(key)).not.toBe(key);
    if (locale !== "en") {
      const translated = t(keys[0]!);
      setLocale("en", { persist: false });
      expect(translated).not.toBe(t(keys[0]!));
    }
  });
});

describe("run INPUT answers", () => {
  const question = (id = "a1") => ({ ...run, approvals: [{ id, type: "INPUT", status: "PENDING", description: "Synthetic question" }] });
  const send = (f: ReturnType<typeof fixture>) => f.rerender().find(n => n.type === "Button" && n.children.includes(t("runDetail.sendAnswer")))?.props;
  const input = (f: ReturnType<typeof fixture>) => f.rerender().find(n => n.type === "TextInput")?.props;
  const draft = async (text = " synthetic answer ") => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(question()));
    await f.load();
    input(f)!.onChangeText(text);
    return f;
  };
  async function withQueue() {
    const f = await draft();
    const h = screenHarness(fileURLToPath(new URL("../app/(tabs)/approvals.tsx", import.meta.url)), "mobile");
    h.session = f.session;
    h.row = { ...h.row, ...question().approvals[0], runId: run.id };
    h.shared = f.shared;
    await h.mount();
    return { f, h };
  }

  it.each(["blur", "unmount"])("shares a terminal conflict after %s without stale feedback", async change => {
    const { f, h } = await withQueue();
    let finish!: (response: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = send(f)!.onPress();
    if (change === "blur") f.navigation.blur();
    else f.unmount();
    finish({ ok: false, status: 409, json: async () => ({ error: "Approval already decided" }) });
    await pending;
    await h.polls[0]();
    h.render();
    expect(h.card()).toBeUndefined();
    expect(f.notification).not.toHaveBeenCalled();
    expect(f.alert).not.toHaveBeenCalled();
  });

  it("a queue answer retires the run prompt even after a stale run poll", async () => {
    const { f, h } = await withQueue();
    const stale = send(f)!.onPress;
    h.card().props.onAnswer("queue answer");
    await vi.waitFor(() => expect(h.rows()).toHaveLength(0));
    fetcher.mockResolvedValueOnce(ok(question()));
    await f.load();
    expect(send(f)).toBeUndefined();
    await stale();
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "POST")).toHaveLength(0);
    expect(f.notification).not.toHaveBeenCalled();
  });

  it.each(["blur", "unmount"])("one INPUT post across run and queue after %s", async change => {
    const { f, h } = await withQueue();
    let finish!: (response: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = send(f)!.onPress();
    if (change === "blur") f.navigation.blur();
    else f.unmount();
    h.card().props.onAnswer("second answer");
    finish(ok({ success: true, decision: "APPROVED" }));
    await pending;
    expect(h.postCount()).toBe(0);
    h.render();
    expect(h.card()).toBeUndefined();
    expect(f.notification).not.toHaveBeenCalled();
  });

  const cloudPrompt = async () => {
    const f = await draft();
    setOfflineModeAccessor(() => true);
    const pending = send(f)!.onPress();
    await vi.waitFor(() => expect(f.alert).toHaveBeenCalledTimes(1));
    expect(f.alert.mock.calls[0][0]).toBe(t("offline.cloudRunTitle"));
    return { f, pending, buttons: f.alert.mock.calls[0][2] };
  };

  it("remounts the draft on a company, session or run change, but not a token rotation", () => {
    const account = { sessionGeneration: 1, tenantId: "first", token: "synthetic" };
    const params = { id: "run-a" };
    const ref = { current: "" };
    let commit!: () => void;
    const route = runInNewContext(compiled.route, {
      useLayoutEffect: (effect: () => void) => { commit = effect; },
      exports: {}, RunDetailScreen: "body", useLocalSearchParams: () => params, useRef: () => ref,
      useAppStore: (select: (state: typeof account) => unknown) => select(account),
      element: (_type: string, props: Node["props"]) => props,
    });
    const original = route();
    commit();
    // A speculative render can be discarded without running its layout effects.
    params.id = "abandoned";
    route();
    expect(original.currentScope.current).toBe(original.scope);
    params.id = "run-a";
    account.token = "rotated";
    expect(route().key).toBe(original.key);
    account.tenantId = "second";
    const company = route();
    expect(company.key).not.toBe(original.key);
    expect(original.currentScope.current).toBe(original.scope);
    commit();
    expect(original.currentScope.current).toBe(company.scope);
    account.sessionGeneration++;
    const next = route();
    expect(next.key).not.toBe(company.key);
    params.id = "run-b";
    expect(route().key).not.toBe(next.key);
  });

  it.each(["blur", "route", "unmount", "company", "withdrawal", "renewal", "question", "access", "stop", "unchanged"])(
    "rechecks the pending answer before a 401 replay after %s", async change => {
      const f = await draft();
      setAuthSessionAccessor(() => ({ ...f.session }));
      fetcher.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
      setApiRefreshHook(async () => {
        if (change === "blur") f.navigation.blur(); // Already back on this screen by the time refresh finishes.
        if (change === "route") f.currentScope.current = "scope-B";
        if (change === "unmount") f.unmount();
        if (change === "company") f.session.tenantId = "other";
        if (change === "withdrawal") f.store.aiConsentAt = null;
        if (change === "renewal") f.store.aiConsentAt = "renewed";
        if (change === "question") {
          fetcher.mockResolvedValueOnce(ok(question("a2")));
          await f.load();
        }
        if (change === "access") {
          fetcher.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) });
          await f.load();
          fetcher.mockResolvedValueOnce(ok(question()));
          await f.load();
        }
        if (change === "stop") {
          f.rerender().find(n => n.type === "Button" && n.children.includes(t("runDetail.stop")))!.props.onPress();
          fetcher.mockResolvedValueOnce(ok({ success: true, status: "CANCELLED" }));
          await f.alert.mock.calls.at(-1)![2].find((b: { style: string }) => b.style === "destructive").onPress();
          f.alert.mockClear();
          f.notification.mockClear();
        }
        fetcher.mockResolvedValueOnce(ok({ success: true, decision: "APPROVED" })).mockResolvedValue(ok(question()));
        f.session.token = "rotated";
        return "rotated";
      });
      await send(f)!.onPress();
      expect(f.session.token).toBe("rotated");
      const posts = fetcher.mock.calls.filter(([url]) => String(url).endsWith("/approvals/a1/decide"));
      expect(posts).toHaveLength(change === "unchanged" ? 2 : 1);
      if (change === "unchanged") {
        expect(posts[1][1].headers.Authorization).toBe("Bearer rotated");
        expect(posts[1][1].body).toBe(posts[0][1].body);
        expect(posts[1][1]).not.toHaveProperty("canReplayAfterRefresh");
        expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
        expect(send(f)).toBeUndefined();
      } else {
        expect(f.notification).not.toHaveBeenCalled();
        expect(f.alert).not.toHaveBeenCalled();
      }
    },
  );

  it("ignores a late acknowledgement after the company changes", async () => {
    const f = await draft();
    let finish!: (value: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = send(f)!.onPress();
    f.session.tenantId = "other";
    f.session.generation++;
    finish(ok({ success: true, decision: "APPROVED" }));
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(f.notification).not.toHaveBeenCalled();
    expect(f.alert).not.toHaveBeenCalled();
  });

  it("SOH-05 preserves the draft on return but retires old input and send callbacks", async () => {
    const f = await draft();
    const staleEdit = input(f)!.onChangeText;
    const staleSend = send(f)!.onPress;
    f.navigation.blur();
    expect(input(f)!.value).toBe(" synthetic answer ");
    await staleSend();
    expect(fetcher).toHaveBeenCalledTimes(1);
    input(f)!.onChangeText("fresh");
    staleEdit("stale");
    expect(input(f)!.value).toBe("fresh");
    fetcher.mockResolvedValueOnce(ok({ success: true, decision: "APPROVED" })).mockResolvedValueOnce(ok(run));
    await send(f)!.onPress();
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ decision: "APPROVED", note: "fresh" });
  });

  it("SOH-05 keeps a rejected note editable but cannot resend it after correction", async () => {
    const f = await draft(" rejected ");
    const previous = send(f)!.onPress;
    fetcher.mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ error: "invalid" }) });
    await previous();
    expect(input(f)!.value).toBe(" rejected ");
    expect(f.shared.settled.has("a1")).toBe(false);
    input(f)!.onChangeText("   ");
    expect(send(f)!.disabled).toBe(true);
    await previous();
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "POST")).toHaveLength(1);
    input(f)!.onChangeText(" corrected ");
    fetcher.mockResolvedValueOnce(ok({ success: true, decision: "APPROVED" })).mockResolvedValueOnce(ok(run));
    await send(f)!.onPress();
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toEqual({ decision: "APPROVED", note: "corrected" });
    expect(f.shared.settled.has("a1")).toBe(true);
  });

  it("SOH-05 follows server INPUTs across three waits and a resumed run without carrying previous edits", async () => {
    const f = fixture("run");
    const waiting = (id: string) => ({ ...question(id), status: "WAITING_APPROVAL" });
    fetcher.mockResolvedValueOnce(ok(waiting("q1")));
    await f.load();
    for (let n = 1; n <= 3; n++) {
      const edit = input(f)!.onChangeText;
      expect(input(f)!.value).toBe("");
      edit(" answer " + n);
      fetcher.mockResolvedValueOnce(ok({ success: true, decision: "APPROVED" }))
        .mockResolvedValueOnce(ok(n === 3 ? run : waiting("q" + (n + 1))));
      await send(f)!.onPress();
      await vi.waitFor(() => expect(f.rerender().some(node => node.type === "TextInput")).toBe(n < 3));
      if (n < 3) {
        await vi.waitFor(() => expect(input(f)?.value).toBe(""));
        input(f)!.onChangeText("new draft");
        edit("late previous edit");
        expect(input(f)!.value).toBe("new draft");
        input(f)!.onChangeText("");
      }
    }
    const posts = fetcher.mock.calls.filter(([, req]) => req.method === "POST");
    expect(posts.map(([url, req]) => [new URL(url).pathname.split("/").slice(-2).join("/"), JSON.parse(req.body)]))
      .toEqual([1, 2, 3].map(n => ["q" + n + "/decide", { decision: "APPROVED", note: "answer " + n }]));
    expect(f.pollEnabled()).toBe(true);
  });

  it("posts a trimmed 4000-character answer once despite double tap and stale poll", async () => {
    const text = "a".repeat(4000);
    const f = await draft(" " + text + " ");
    const press = send(f)!.onPress;
    fetcher.mockResolvedValueOnce(ok({ success: true, decision: "APPROVED" })).mockResolvedValue(ok(question()));
    await Promise.all([press(), press()]);
    await f.load();
    await press();
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "POST")).toHaveLength(1);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ decision: "APPROVED", note: text });
    expect(send(f)).toBeUndefined();
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
  });

  it("rejects oversized input visibly without silently clipping it", async () => {
    const f = await draft("x".repeat(4001));
    expect(send(f)!.disabled).toBe(true);
    await send(f)!.onPress();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(f.rerender().some(n => n.type === "Text" && n.children.includes(t("relayChat.tooLong", { length: 4001, max: 4000 })))).toBe(true);
  });

  it("does not transfer a draft or stale submission to a replacement question", async () => {
    const f = await draft();
    const stale = send(f)!.onPress;
    fetcher.mockResolvedValueOnce(ok(question("a2")));
    await f.load();
    expect(input(f)!.value).toBe("");
    await stale();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("asks for AI consent before any dispatch", async () => {
    const f = await draft();
    f.store.aiConsentAt = null;
    await send(f)!.onPress();
    expect(f.store.setConsentSheetVisible).toHaveBeenCalledWith(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("cloud cancellation leaves the unsent answer visible and retryable", async () => {
    const { f, pending, buttons } = await cloudPrompt();
    buttons[0].onPress();
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(f.notification).not.toHaveBeenCalled();
    expect(input(f)!.value).toBe(" synthetic answer ");
    expect(send(f)!.loading).toBe(false);
    expect(f.rerender().some(n => n.type === "Text" && n.children.includes(t("relayChat.notSent")))).toBe(true);
    setOfflineModeAccessor(null);
    fetcher.mockResolvedValueOnce(ok({ success: true, decision: "APPROVED" })).mockResolvedValueOnce(ok(run));
    await send(f)!.onPress();
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
  });

  it.each(["company", "route", "consent", "question", "unmount"])("cloud confirmation rechecks %s before sending", async change => {
    const { f, pending, buttons } = await cloudPrompt();
    if (change === "company") { f.session.tenantId = "other"; f.session.generation++; }
    if (change === "route") f.currentScope.current = "scope-B";
    if (change === "consent") f.store.aiConsentAt = null;
    if (change === "unmount") f.unmount();
    if (change === "question") {
      fetcher.mockResolvedValueOnce(ok(question("a2")));
      await f.load();
    }
    buttons[1].onPress();
    await pending;
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "POST")).toHaveLength(0);
    expect(f.notification).not.toHaveBeenCalledWith("success");
  });

  it.each([401, 403, 404])("a %i while awaiting cloud consent invalidates the old INPUT", async status => {
    const { f, pending, buttons } = await cloudPrompt();
    const stale = send(f)!.onPress;
    fetcher.mockResolvedValueOnce({ ok: false, status, json: async () => ({ error: "raw-detail" }) });
    await f.load();
    buttons[1].onPress();
    await pending;
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "POST")).toHaveLength(0);
    expect(send(f)).toBeUndefined();
    expect(f.rerender().find(n => n.type === "EmptyState")?.props.actionLabel).toBe(t("common.retry"));
    // Even a retry returning the same id cannot revive the old tap or draft.
    setOfflineModeAccessor(null);
    fetcher.mockResolvedValueOnce(ok(question()));
    await f.load();
    expect(input(f)!.value).toBe("");
    await stale();
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "POST")).toHaveLength(0);
  });

  it("a transient refresh failure retains the question and unsent draft", async () => {
    const f = await draft();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await f.load();
    expect(input(f)!.value).toBe(" synthetic answer ");
    expect(f.rerender().some(n => n.children.includes(t("common.networkError")))).toBe(true);
  });

  it.each(["tap", "cloud"])("a confirmed stop blocks an INPUT %s before the stop acknowledgement", async mode => {
    const prompt = mode === "cloud" ? await cloudPrompt() : null;
    const f = prompt?.f ?? await draft();
    const press = send(f)!.onPress;
    f.rerender().find(n => n.type === "Button" && n.children.includes(t("runDetail.stop")))!.props.onPress();
    let finish!: (value: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const stop = f.alert.mock.calls.at(-1)![2].find((button: { style: string }) => button.style === "destructive").onPress();
    if (prompt) { prompt.buttons[1].onPress(); await prompt.pending; }
    else await press();
    expect(fetcher.mock.calls.filter(([url]) => String(url).includes("/approvals/"))).toHaveLength(0);
    expect(send(f)!.disabled).toBe(true);
    finish(ok({ success: true, status: "CANCELLED" }));
    await stop;
  });

  it("confirmed cloud action commits once and warns on failed handoff without exposing server text", async () => {
    const { f, pending, buttons } = await cloudPrompt();
    fetcher.mockResolvedValueOnce(ok({ success: true, decision: "APPROVED", claimFailed: true, error: "raw-detail" })).mockResolvedValueOnce(ok(question()));
    buttons[1].onPress();
    await pending;
    expect(fetcher.mock.calls.filter(([, req]) => req.method === "POST")).toHaveLength(1);
    expect(f.alert).toHaveBeenLastCalledWith(t("common.error"), t("approvals.handoffIncomplete", { reason: t("approvals.handoffNeedsAttention") }));
    expect(f.notification).not.toHaveBeenCalledWith("success");
    expect(send(f)).toBeUndefined();
  });

  it("a newer server says why the handoff failed: its reason and its text are not dropped", async () => {
    const { f, pending, buttons } = await cloudPrompt();
    fetcher.mockResolvedValueOnce(ok({ success: true, decision: "APPROVED", claimFailed: true, error: "raw-detail", errorReason: { code: "HANDOFF_INCOMPLETE", params: {} } })).mockResolvedValueOnce(ok(question()));
    buttons[1].onPress();
    await pending;
    expect(f.alert).toHaveBeenLastCalledWith(t("common.error"), saidHandoff("raw-detail", { code: "HANDOFF_INCOMPLETE", params: {} }));
    expect(saidHandoff("raw-detail", { code: "HANDOFF_INCOMPLETE", params: {} })).toContain("raw-detail");
  });
});

describe("run steering lifetime", () => {
  const composer = (f: ReturnType<typeof fixture>) => f.rerender().find(n => n.type === "SteerComposer")!.props;
  async function draft() {
    const f = fixture("run");
    setAuthSessionAccessor(() => ({ ...f.session }));
    fetcher.mockResolvedValueOnce(ok(run));
    await f.load();
    composer(f).onChange("synthetic guidance");
    return f;
  }
  const accepted = () => ok({ success: true, id: "message" });
  it.each([false, true])("settles a delivered draft silently after blur (edited=%s)", async edited => {
    const f = await draft();
    fetcher.mockResolvedValueOnce(accepted());
    const pending = composer(f).onSend();
    f.navigation.blur();
    if (edited) composer(f).onChange("replacement");
    await pending;
    expect(f.announce).not.toHaveBeenCalled();
    expect(composer(f).value).toBe(edited ? "replacement" : "");
    expect(f.notification).not.toHaveBeenCalled();
  });

  it("permits new guidance after access recovery while an old response is pending", async () => {
    const f = await draft();
    let release!: () => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(accepted()); }));
    const pending = composer(f).onSend();
    fetcher.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) });
    await f.load();
    fetcher.mockResolvedValueOnce(ok(run));
    await f.load();
    composer(f).onChange("replacement");
    fetcher.mockResolvedValueOnce(accepted());
    await composer(f).onSend();
    release();
    await pending;
    expect(composer(f).value).toBe("");
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
  });

  it("keeps the draft on a negative acknowledgement", async () => {
    const f = await draft();
    fetcher.mockResolvedValueOnce(ok({ success: false }));
    await composer(f).onSend();
    expect(f.announce).toHaveBeenCalledExactlyOnceWith(t("runDetail.steerFailed"));
    expect(composer(f).value).toBe("synthetic guidance");
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("error");
  });

  it("sends once and preserves edits made during delivery", async () => {
    const f = await draft();
    fetcher.mockResolvedValue(accepted());
    const send = composer(f).onSend;
    const pending = Promise.all([send(), send()]);
    composer(f).onChange("new draft");
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(composer(f).value).toBe("new draft");
    expect(composer(f).busy).toBe(false);
  });

  for (const stage of ["cloud", "refresh"]) {
    it.each(["blur", "route", "withdrawn", "renewed", "edit", "completed", "unchanged"])(
      stage + " checks before sending guidance after %s", async change => {
        const f = await draft();
        const update = async () => {
          if (change === "blur") f.navigation.blur();
          if (change === "route") f.currentScope.current = "scope-B";
          if (change === "withdrawn") f.store.aiConsentAt = null;
          if (change === "renewed") f.store.aiConsentAt = "renewed";
          if (change === "edit") composer(f).onChange("replacement");
          if (change === "completed") {
            fetcher.mockResolvedValueOnce(ok({ ...run, status: "COMPLETED" }));
            await f.load();
          }
          fetcher.mockResolvedValueOnce(accepted());
        };
        if (stage === "cloud") {
          setOfflineModeAccessor(() => true);
          const pending = composer(f).onSend();
          await vi.waitFor(() => expect(f.alert).toHaveBeenCalledOnce());
          await update();
          f.alert.mock.calls[0][2][1].onPress();
          await pending;
        } else {
          fetcher.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
          setApiRefreshHook(async () => {
            await update();
            return f.session.token = "rotated";
          });
          await composer(f).onSend();
          expect(f.session.token).toBe("rotated");
        }
        const posts = fetcher.mock.calls.filter(([url]) => String(url).endsWith("/steer"));
        expect(posts).toHaveLength(Number(stage === "refresh") + Number(change === "unchanged"));
        expect(f.notification).toHaveBeenCalledTimes(Number(change === "unchanged"));
        expect(f.announce.mock.calls).toEqual(change === "unchanged" ? [[t("runDetail.steerSent")]] : []);
        if (change === "unchanged") expect(composer(f).value).toBe("");
      });
  }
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
    expect(f.announce).toHaveBeenCalledExactlyOnceWith(t("status.cancelled"));
    expect(stopButton(f)).toBeUndefined();
    expect(f.rerender().some(n => n.type === "SteerComposer")).toBe(false);
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
  });

  it.each(["recorded", "failed", "unknown"])("sends Stop first and never waits for its signed record (%s)", async outcome => {
    let finish!: (value: string) => void;
    const record = vi.fn(() => { expect(fetcher).toHaveBeenCalledTimes(2); return new Promise<string>(resolve => { finish = resolve; }); });
    const f = fixture("run", { record });
    const shows = (key: string) => f.rerender().some(n => n.type === "Text" && n.children.includes(t("signedStop." + key)));
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    expect(f.alert.mock.calls.at(-1)![1]).toBe(t("runDetail.stopBody") + "\n\n" + t("signedStop.prompt"));
    expect(record).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(ok({ success: true, status: "CANCELLED" }));
    await confirmation(f).onPress();
    // Stopped and shown as stopped while the signature is still pending.
    expect(f.announce).toHaveBeenCalledExactlyOnceWith(t("status.cancelled"));
    expect(stopButton(f)).toBeUndefined();
    expect(shows("signing")).toBe(true);
    finish(outcome); await Promise.resolve(); await Promise.resolve();
    expect(shows(outcome)).toBe(true);
    expect(shows("signing")).toBe(false);
    expect(f.alert).toHaveBeenCalledTimes(1); // A failed record is never a Stop error.
    expect(f.announce).toHaveBeenLastCalledWith(t("signedStop." + outcome));
  });

  it("keeps a failed Stop visible as failed even when its record was saved", async () => {
    const f = fixture("run", { record: async () => "recorded" });
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await confirmation(f).onPress();
    expect(f.alert).toHaveBeenLastCalledWith(t("common.error"), t("common.networkError"));
    expect(f.rerender().some(n => n.children.includes(t("signedStop.recorded")))).toBe(true);
    expect(stopButton(f)?.props.loading).toBe(false);
    expect(f.announce).not.toHaveBeenCalledWith(t("status.cancelled"));
  });

  it("shows a failed Stop at once while its record is pending, and the next Stop may sign", async () => {
    let finish!: (value: string) => void;
    const held = vi.fn(() => () => new Promise<string>(resolve => { finish = resolve; }));
    const f = fixture("run", { held });
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await confirmation(f).onPress();
    expect(f.alert).toHaveBeenLastCalledWith(t("common.error"), t("common.networkError"));
    expect(f.rerender().some(n => n.children.includes(t("signedStop.signing")))).toBe(true);
    finish("failed"); await Promise.resolve(); await Promise.resolve();
    expect(f.rerender().some(n => n.children.includes(t("signedStop.failed")))).toBe(true);
    stopButton(f)!.props.onPress();
    expect(held).toHaveBeenCalledTimes(2);
    expect(f.alert.mock.calls.at(-1)![1]).toBe(t("runDetail.stopBody") + "\n\n" + t("signedStop.prompt"));
  });

  it.each(["blur", "unmount", "route", "account", "access"])("handles a record that settles after %s", async change => {
    let finish!: (value: string) => void;
    const phone = { signal: new AbortController().signal } as PhoneSession;
    const held = vi.fn(() => () => new Promise<string>(resolve => { finish = resolve; }));
    const f = fixture("run", { held, phone });
    const shows = (key: string) => f.rerender().some(n => n.type === "Text" && n.children.includes(t("signedStop." + key)));
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    expect(held).toHaveBeenCalledExactlyOnceWith("fixture-session", f.session, phone);
    fetcher.mockResolvedValueOnce(ok({ success: true, status: "CANCELLED" }));
    await confirmation(f).onPress();
    f.announce.mockClear();
    if (change === "blur") f.navigation.blur();
    if (change === "unmount") f.unmount();
    if (change === "route") f.currentScope.current = "scope-B";
    const signedIn = { ...f.session };
    if (change === "account") f.session.generation++;
    if (change === "access") { fetcher.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) }); await f.load(); }
    finish("unknown"); await Promise.resolve(); await Promise.resolve();
    // The run keeps its honest outcome wherever the person went; another account never sees it.
    expect(shows("unknown")).toBe(change !== "account");
    expect(shows("signing")).toBe(false);
    expect(stopOutcome(signedIn, "fixture-session")).toBe("unknown");
    expect(f.announce).toHaveBeenCalledTimes(change === "access" ? 1 : 0);
  });

  it.each(["on screen", "left"])("an old Stop outcome does not stand under the same run when it works again (%s)", async where => {
    let finish!: (value: string) => void;
    const f = fixture("run", { record: () => new Promise<string>(resolve => { finish = resolve; }) });
    const line = (g = f) => g.rerender().some(n => n.type === "Text" && ["signing", "recorded", "unknown", "failed"].some(k => n.children.includes(t("signedStop." + k))));
    const reads = async (g: typeof f, status: string) => { fetcher.mockResolvedValueOnce(ok({ ...run, status })); await g.load(); };
    await reads(f, "RUNNING");
    stopButton(f)!.props.onPress();
    let stopped!: (value: unknown) => void;
    fetcher.mockReturnValueOnce(new Promise(resolve => { stopped = resolve; }));
    const pressed = confirmation(f).onPress();
    if (where === "left") f.unmount(); // before the Stop was answered
    stopped(ok({ success: true, status: "CANCELLED" }));
    await pressed;
    finish("recorded"); await Promise.resolve(); await Promise.resolve();
    const g = where === "left" ? fixture("run", { generation: f.session.generation }) : f;
    expect(line(g)).toBe(true);
    await reads(g, "CANCELLED");
    expect(line(g)).toBe(true); // still ended: it is about this Stop
    await new Promise(resolve => setTimeout(resolve, 2));
    await reads(g, "RUNNING");
    expect(line(g)).toBe(false);
    await reads(g, "COMPLETED");
    expect(line(g)).toBe(false);
  });

  it("the Stop answer itself counts as the end; a read asked before it does not count as working again", async () => {
    const f = fixture("run", { record: async () => "recorded" });
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    let stopped!: (value: unknown) => void;
    fetcher.mockReturnValueOnce(new Promise(resolve => { stopped = resolve; }));
    const pressed = confirmation(f).onPress();
    f.unmount();
    const g = fixture("run", { generation: f.session.generation });
    const line = () => g.rerender().some(n => n.children.includes(t("signedStop.recorded")));
    let answered!: (value: unknown) => void;
    fetcher.mockReturnValueOnce(new Promise(resolve => { answered = resolve; }));
    const early = g.load();
    await new Promise(resolve => setTimeout(resolve, 2));
    stopped(ok({ success: true, status: "CANCELLED" })); await pressed;
    await new Promise(resolve => setTimeout(resolve, 2));
    answered(ok(run)); await early;
    expect(line()).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 2));
    fetcher.mockResolvedValueOnce(ok(run)); await g.load();
    expect(line()).toBe(false);
  });

  it("a run that never ended keeps the line: the Stop failed and it just goes on", async () => {
    const f = fixture("run", { record: async () => "recorded" });
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    fetcher.mockRejectedValueOnce(new TypeError("synthetic disconnect"));
    await confirmation(f).onPress();
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    expect(f.rerender().some(n => n.children.includes(t("signedStop.recorded")))).toBe(true);
  });

  it("asks for a lost receipt again when the run is opened, focused or brought to the front, not when it leaves", async () => {
    const reread = vi.fn();
    const f = fixture("run", { reread });
    expect(reread).toHaveBeenCalledExactlyOnceWith("fixture-session");
    f.navigation.blur();
    f.changeAppState("background");
    expect(reread).toHaveBeenCalledTimes(1);
    f.navigation.focus();
    f.changeAppState("active");
    expect(reread).toHaveBeenCalledTimes(3);
    f.unmount();
    f.navigation.focus();
    f.changeAppState("active");
    expect(reread).toHaveBeenCalledTimes(3);
  });

  // The whole phone path with the switch ON: verified delivery, Stop, signature, lost answer, screen left, screen opened again.
  it("keeps a signed Stop through a lost answer and a left screen until its receipt is read", async () => {
    vi.stubEnv("EXPO_PUBLIC_SIGNED_STOP", "1");
    const life = new AbortController();
    const generation = ++signIns;
    const phone = { userId: "synthetic-user", tenantId: "synthetic-tenant", generation, signal: life.signal, enrolled: () => true,
      active: () => !life.signal.aborted, handle: () => "a".repeat(64), credential: () => ({ deviceId: "d", keyId: "k" }),
      confirmStop: vi.fn(async () => "A".repeat(86)) } as unknown as PhoneSession;
    const bound = { tenantId: "synthetic-tenant", userId: "synthetic-user", deviceId: "d", keyId: "k", sessionId: "s",
      runId: "fixture-session", relaySessionId: "relay1" };
    const owner = { generation, token: "synthetic-token", userId: "synthetic-user", tenantId: "synthetic-tenant" };
    let saved: object | null = null; // the server's record, and whether its answers get through
    let online = false;
    let status = "RUNNING";
    const sent: string[] = [];
    fetcher.mockImplementation(async (url: string, init: RequestInit) => {
      const path = String(url).replace(/^.*\/api\/v1/, "");
      const body = init.body ? JSON.parse(String(init.body)) : {};
      sent.push(path);
      if (path === "/paired-stops/v1/review") return ok({ fields: bound });
      if (path === "/paired-stops/v1/record") {
        const r = (c: string) => c.repeat(32);
        saved = { recorded: true, attempt: { runId: "fixture-session", nonce: body.envelope.payload.nonce }, receipt: {
          protocol: "braavo.stop-audit", version: 1, receiptRef: r("1"), actorRef: r("2"), deviceRef: r("3"), sessionRef: r("4"),
          phoneSessionRef: r("5"), decision: "STOPPED", decidedAtMs: Date.now(),
          scope: { tenantRef: r("6"), runRef: r("7"), approvalRef: r("8"), actionRef: r("9") } } };
        throw new TypeError("answer lost");
      }
      if (path === "/paired-stops/v1/receipt") {
        if (!online) throw new TypeError("offline");
        expect(body).toEqual({ approvalId: "p16_x", nonce: (saved as any).attempt.nonce });
        return ok(saved);
      }
      if (path.endsWith("/stop")) return ok({ success: true, status: status = "CANCELLED" });
      return ok({ ...run, status });
    });
    try {
      await holdStop({ approvalId: "p16_x", ...bound, executingRunId: null }, owner, phone);
      const shows = (f: ReturnType<typeof fixture>, key: string) =>
        f.rerender().some(n => n.type === "Text" && n.children.includes(t("signedStop." + key)));
      const f = fixture("run", { held: heldStop, phone, generation });
      await f.load();
      stopButton(f)!.props.onPress();
      expect(f.alert.mock.calls.at(-1)![1]).toContain(t("signedStop.prompt"));
      await confirmation(f).onPress();
      f.unmount(); // left before the answer
      await vi.waitFor(() => expect(sent.filter(p => p.endsWith("/receipt"))).toHaveLength(1));
      await vi.waitFor(() => expect(stopOutcome(owner, "fixture-session")).toBe("unknown"));
      expect(sent.indexOf("/runs/fixture-session/stop")).toBeLessThan(sent.indexOf("/paired-stops/v1/record"));

      for (let tick = 0; tick < 50; tick++) await Promise.resolve(); // that read has failed and is over
      online = true;
      const again = fixture("run", { held: heldStop, phone, generation });
      expect(shows(again, "unknown")).toBe(true); // the line is still there, and opening the run reads again
      await vi.waitFor(() => expect(shows(again, "recorded")).toBe(true));
      expect(sent.filter(p => p.endsWith("/record"))).toHaveLength(1);
      expect((phone.confirmStop as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
      expect(shows(fixture("run"), "recorded")).toBe(false); // the next sign-in
    } finally { life.abort(); vi.unstubAllEnvs(); }
  });

  it("shows no signature text without a held delivery", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    expect(f.alert.mock.calls.at(-1)![1]).toBe(t("runDetail.stopBody"));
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

  it("retires a stop dialog on blur even after returning", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    f.navigation.blur();
    await confirmation(f).onPress();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["blur", "route", "unmount", "completed", "access", "unchanged"])("rechecks Stop before replay after %s", async change => {
    const f = fixture("run");
    setAuthSessionAccessor(() => ({ ...f.session }));
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    fetcher.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    setApiRefreshHook(async () => {
      if (change === "blur") f.navigation.blur();
      if (change === "route") f.currentScope.current = "scope-B";
      if (change === "unmount") f.unmount();
      if (change === "completed") {
        fetcher.mockResolvedValueOnce(ok({ ...run, status: "COMPLETED" }));
        await f.load();
      }
      if (change === "access") {
        fetcher.mockResolvedValueOnce({ ok: false, status: 403, json: async () => ({}) });
        await f.load();
        fetcher.mockResolvedValueOnce(ok(run)); await f.load();
      }
      fetcher.mockResolvedValueOnce(ok({ success: true, status: "CANCELLED" }));
      return f.session.token = "rotated";
    });
    await confirmation(f).onPress();
    expect(f.session.token).toBe("rotated");
    const posts = fetcher.mock.calls.filter(([url]) => String(url).endsWith("/stop"));
    expect(posts).toHaveLength(change === "unchanged" ? 2 : 1);
    expect(f.notification).toHaveBeenCalledTimes(change === "unchanged" ? 1 : 0);
    expect(f.alert).toHaveBeenCalledTimes(1);
    if (change === "blur") expect(stopButton(f)?.props.loading).toBe(false);
  });

  it("a stale Stop prompt or button cannot stop the previous run after navigation", async () => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    const press = stopButton(f)!.props.onPress;
    press();
    const confirm = confirmation(f).onPress;
    f.currentScope.current = "scope-B";
    await confirm();
    press();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(f.alert).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("late stop completion cannot notify a different run (success=%s)", async success => {
    const f = fixture("run");
    fetcher.mockResolvedValueOnce(ok(run)); await f.load();
    stopButton(f)!.props.onPress();
    let finish!: (value: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const stop = confirmation(f).onPress();
    f.currentScope.current = "scope-B";
    finish(success ? ok({ success: true, status: "CANCELLED" }) : { ok: false, status: 403, json: async () => ({}) });
    await stop;
    expect(f.notification).not.toHaveBeenCalled();
    expect(f.alert).toHaveBeenCalledTimes(1);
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
    expect(f.announce).toHaveBeenCalledExactlyOnceWith(t("status.cancelled"));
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


describe("relay command lifetime", () => {
  async function prepare(action: string) {
    const f = fixture("companion");
    setAuthSessionAccessor(() => ({ ...f.session }));
    const row = { ...event(1), type: "approval-request", actionId: "a1", dialogText: "Synthetic" };
    fetcher.mockResolvedValueOnce(ok({ events: [row], lastSeq: 1, ended: false }));
    await f.load();
    const composer = () => f.rerender().find(n => n.type === "CompanionSteerComposer")!.props;
    composer().onChange("guidance");
    const view = f.rerender();
    const send = view.find(n => n.type === "CompanionSteerComposer")!.props.onSend;
    const decide = view.find(n => n.type === "EventRow")!.props.onDecide;
    if (action === "kill") view.find(n => n.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
    const submit = action === "kill" ? f.alert.mock.calls[0][2][1].onPress :
      action === "steer" ? send : () => decide("a1", action === "approve");
    f.alert.mockClear();
    return { f, submit, composer };
  }
  for (const action of ["kill", "approve", "reject", "steer"]) {
    // Stop and Deny have no offline question to wait at: they are rechecked at the refresh alone, also with the setting on.
    const halts = action === "kill" || action === "reject";
    for (const stage of [halts ? "blocked refresh" : "cloud", "refresh"]) {
      it.each(["blur", "disabled", "ended", "unchanged", ...(action === "steer" ? ["withdrawn", "edit"] : [])])(
        action + " " + stage + " rechecks after %s", async change => {
          const { f, submit, composer } = await prepare(action);
          const update = async () => {
            if (change === "blur") f.navigation.blur();
            if (change === "disabled") f.store.approvalsOnPhone = false;
            if (change === "withdrawn") f.store.aiConsentAt = null;
            if (change === "edit") composer().onChange("new draft");
            if (change === "ended") {
              fetcher.mockResolvedValueOnce(ok({ events: [], lastSeq: 1, ended: true }));
              await f.load();
            }
            fetcher.mockResolvedValueOnce(ok({ success: true }));
          };
          if (stage === "cloud") {
            setOfflineModeAccessor(() => true);
            const pending = submit();
            await vi.waitFor(() => expect(f.alert).toHaveBeenCalledOnce());
            await update();
            f.alert.mock.calls[0][2][1].onPress();
            await pending;
          } else {
            if (stage === "blocked refresh") setOfflineModeAccessor(() => true);
            fetcher.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
            setApiRefreshHook(async () => { await update(); return f.session.token = "rotated"; });
            await submit();
            expect(f.session.token).toBe("rotated");
            expect(f.alert.mock.calls.map(c => c[0])).not.toContain(t("offline.cloudRunTitle"));
          }
          const posts = fetcher.mock.calls.filter(([url]) => String(url).endsWith("/commands"));
          expect(posts).toHaveLength(Number(stage !== "cloud") + Number(change === "unchanged"));
          expect(f.notification).toHaveBeenCalledTimes(Number(change === "unchanged"));
          const label = action === "approve" || action === "reject" ? "companion.decisionSent" : "companion.commandRequested";
          expect(f.announce.mock.calls).toEqual(change === "unchanged" ? [[t(label)]] : []);
        });
    }
  }
  const commands = () => fetcher.mock.calls.filter(([url]) => String(url).endsWith("/commands")).map(([, init]) => JSON.parse(init.body));
  it.each([["kill", { type: "kill" }], ["reject", { type: "reject", actionId: "a1" }]])("with AI requests blocked, %s goes out at once and asks nothing", async (action, body) => {
    const { f, submit } = await prepare(action);
    setOfflineModeAccessor(() => true);
    fetcher.mockResolvedValueOnce(ok({ success: true }));
    await submit();
    expect(commands()).toEqual([body]);
    expect(f.alert).not.toHaveBeenCalled();
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
  });

  it.each(["approve", "steer"])("with AI requests blocked, %s asks first and a no sends nothing", async action => {
    const { f, submit } = await prepare(action);
    setOfflineModeAccessor(() => true);
    const pending = submit();
    await vi.waitFor(() => expect(f.alert).toHaveBeenCalledOnce());
    expect(f.alert.mock.calls[0][0]).toBe(t("offline.cloudRunTitle"));
    expect(commands()).toEqual([]);
    f.alert.mock.calls[0][2][0].onPress();
    await pending;
    expect(commands()).toEqual([]);
    expect(f.notification).not.toHaveBeenCalled();
  });

  it.each([403, 404])("clears private events after late %s despite blur and an older poll", async status => {
    const { f, submit } = await prepare("steer");
    fetcher.mockResolvedValueOnce({ ok: false, status, json: async () => ({}) });
    const pending = submit();
    f.navigation.blur();
    fetcher.mockResolvedValueOnce(ok({ events: [event(2)], lastSeq: 2, ended: false }));
    const older = f.load();
    await pending;
    await older;
    expect(f.rerender().some(n => n.type === "EventRow")).toBe(false);
    expect(f.notification).not.toHaveBeenCalled();
    expect(f.pollEnabled()).toBe(false);
  });

  it("retires pending commands on ended status without stopping event polling", async () => {
    const { f, submit } = await prepare("approve");
    setOfflineModeAccessor(() => true);
    const pending = submit();
    await vi.waitFor(() => expect(f.alert).toHaveBeenCalledOnce());
    const status = { ...event(2), type: "status", state: "ended" };
    fetcher.mockResolvedValueOnce(ok({ events: [status], lastSeq: 2, ended: false }));
    await f.load();
    expect(f.rerender().some(n => n.type === "CompanionSteerComposer")).toBe(false);
    expect(f.pollEnabled()).toBe(true);
    fetcher.mockResolvedValueOnce(ok({ events: [], lastSeq: 2, ended: false }));
    await f.load();
    f.alert.mock.calls[0][2][1].onPress();
    await pending;
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/commands"))).toBe(false);
  });

  it.each(SUPPORTED_LOCALES)("%s announces only the safe relay result on disconnect", async locale => {
    setLocale(locale, { persist: false });
    const { f, submit } = await prepare("steer");
    fetcher.mockRejectedValueOnce(new TypeError("private synthetic text"));
    await submit();
    expect(f.announce).toHaveBeenCalledExactlyOnceWith(t("companion.commandUnknown"));
  });

  it("keeps relay success when native speech is unavailable", async () => {
    const { f, submit } = await prepare("approve");
    f.announce.mockImplementationOnce(() => { throw new Error("Speech unavailable"); });
    fetcher.mockResolvedValueOnce(ok({ success: true }));
    await submit();
    expect(f.announce).toHaveBeenCalledOnce();
    expect(f.alert).not.toHaveBeenCalled();
    expect(f.notification).toHaveBeenCalledExactlyOnceWith("success");
  });

  it("exposes the stop button as busy and disabled until the relay answers", async () => {
    const { f, submit } = await prepare("kill");
    const button = () => f.rerender().find(n => n.props.accessibilityLabel === t("companion.kill"))!;
    fetcher.mockResolvedValueOnce(ok({ success: true }));
    const pending = submit();
    expect(button().props.accessibilityState).toEqual({ busy: true, disabled: true });
    await pending;
    expect(button().props.accessibilityState).toEqual({ busy: false, disabled: false });
  });

  it("retires an unconfirmed stop on blur", async () => {
    const { f, submit } = await prepare("kill");
    f.navigation.blur();
    await submit();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("a sealed session on the companion screen (ONY-15)", () => {
  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
  async function sealedScreen(sealed = true, receipts = false) {
    vault.items.clear();
    const phone = lastingPhone({ userId: "synthetic-user", tenantId: "synthetic-tenant" });
    const computer = await fakeComputer("fixture-session", [phone.key], receipts);
    const server = { withheld: false, ended: false };
    fetcher.mockImplementation(async (url: string, init: { method?: string; body?: string } = {}) => {
      if (url.includes("/sealed-peers")) return ok(computer.peers(phone.key));
      if (init.method === "POST") { const body = JSON.parse(init.body!); await computer.take(body); return ok({ success: true, ...(receipts && body.type === "kill" ? { commandId: body.commandId } : {}) }); }
      const page = { ...computer.page(Number(/after=(\d+)/.exec(url)![1])), ...(server.ended ? { ended: true } : {}) };
      return ok(server.withheld ? { ...page, events: page.events.filter(e => !String(e.type).startsWith("sealed")), sealed: "refused" } : page);
    });
    const f = fixture("companion", { sealed, receipts, lasting: phone.relay });
    const show = async () => { f.rerender(); await settle(); return f.rerender(); };
    const tick = async () => { await f.load(); await settle(); return show(); };
    const card = async () => (await show()).find(n => n.type === "SealedCompanionCard")!;
    return { f, phone, computer, server, show, tick, card, stop: () => { f.unmount(); computer.host.stop(); } };
  }

  it("whole path: letters, allow on both sides, private text, a message and a Yes in two halves", async () => {
    const { f, phone, computer, tick, card, stop } = await sealedScreen();
    computer.push({ type: "agent-turn", summary: "readable words of somebody else" });
    await tick();
    expect((await card()).props.view.step).toBe("ask");
    expect((await tick()).some(n => n.type === "CompanionSteerComposer")).toBe(false);
    await (await card()).props.companion.allow();
    await settle();
    expect((await card()).props.view.step).toBe("announced");
    await computer.allow(phone.key);
    await computer.host.event({ type: "agent-turn", summary: "private words" });
    await computer.ask("act-1", "Run the private command?");
    let tree = await tick();
    expect((await card()).props.view.step).toBe("open");
    const rows = () => tree.filter(n => n.type === "EventRow");
    expect(rows().map(n => n.props.event.summary ?? n.props.event.actionId)).toEqual(["private words", "act-1"]);
    expect(rows().at(-1)!.props.sealedText).toBe("Run the private command?");
    await rows().at(-1)!.props.onDecide("act-1", true);
    expect(computer.commands.slice(-2).map(c => c.type)).toEqual(["sealed", "approve"]);
    expect(computer.acted).toEqual([{ type: "approve", actionId: "act-1" }]);
    tree = f.rerender();
    tree.find(n => n.type === "CompanionSteerComposer")!.props.onChange("private answer");
    await f.rerender().find(n => n.type === "CompanionSteerComposer")!.props.onSend();
    expect(computer.acted.at(-1)).toEqual({ type: "steer", message: "private answer" });
    expect(JSON.stringify(fetcher.mock.calls)).not.toMatch(/private/);
    expect(String(fetcher.mock.calls[0]![0])).toContain("include=sealed");
    stop();
  });

  describe("receipts (EXPO_PUBLIC_RELAY_RECEIPTS)", () => {
    async function opened() {
      const s = await sealedScreen(true, true);
      await s.tick();
      await (await s.card()).props.companion.allow();
      await settle();
      await s.computer.allow(s.phone.key);
      await s.tick();
      const composer = () => s.f.rerender().find(n => n.type === "CompanionSteerComposer")!.props;
      const send = async (text: string) => { composer().onChange(text); await composer().onSend(); await settle(); };
      return { ...s, composer, send };
    }

    it("a message carries its ids sealed, and only the computer's sealed answer counts", async () => {
      const { computer, composer, send, tick, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: "turn-1" });
      await tick();
      await send("private answer");
      const { commandId } = computer.acted.at(-1) as { commandId: string };
      expect(computer.acted.at(-1)).toEqual({ type: "steer", message: "private answer", commandId: expect.any(String), turnId: "turn-1" });
      expect(composer().feedback).toBe(t("companion.receipt.waiting"));
      computer.push({ type: "command-receipt", commandId, outcome: "written" }); // made up by the server
      await tick();
      expect(composer().feedback).toBe(t("companion.receipt.waiting"));
      await computer.host.event({ type: "command-receipt", commandId, outcome: "written", turnId: "turn-1" });
      await tick();
      expect(composer().feedback).toBe(t("companion.receipt.written"));
      expect(JSON.stringify(fetcher.mock.calls)).not.toContain(commandId);
      stop();
    });

    it("a computer that says nothing: the words come back, and sent again at once they are the same command", async () => {
      const { computer, composer, send, tick, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      await send("private answer");
      expect(composer().value).toBe("");
      for (let i = 0; i < 8; i++) await tick();
      expect(composer().feedback).toBe(t("companion.receipt.no_answer"));
      expect(composer().value).toBe("private answer");
      await composer().onSend();
      await settle();
      // One id for both: the bridge that takes them carries out the first only.
      const ids = computer.acted.map(c => c.commandId);
      expect(ids).toEqual([expect.any(String), ids[0]]);
      stop();
    });

    it("the words came back and were cleared: typed again later they are a new command and run", async () => {
      const { computer, composer, send, tick, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      await send("continue");
      for (let i = 0; i < 8; i++) await tick();
      expect(composer().value).toBe("continue");
      composer().onChange("");
      await send("continue");
      const ids = computer.acted.map(c => c.commandId);
      expect(ids).toHaveLength(2);
      expect(ids[1]).not.toBe(ids[0]);
      stop();
    });

    it("only the receipt was lost and the message opened a turn: the words given back are still the same command", async () => {
      const { computer, composer, send, tick, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      await send("private answer");
      await computer.host.event({ type: "turn", turnId: "turn-of-it" });
      for (let i = 0; i < 8; i++) await tick();
      expect(composer().value).toBe("private answer");
      await composer().onSend();
      await settle();
      const ids = computer.acted.map(c => c.commandId);
      expect(ids).toEqual([expect.any(String), ids[0]]);
      stop();
    });

    const pressStop = async (f: Awaited<ReturnType<typeof opened>>["f"]) => {
      f.rerender().find(n => n.type === "Pressable" && n.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
      await f.alert.mock.calls.at(-1)![2].find((b: { style: string }) => b.style === "destructive").onPress();
      await settle();
      return JSON.parse(fetcher.mock.calls.filter(c => c[1]?.method === "POST").at(-1)![1].body).commandId as string;
    };

    it("a daemon chat goes on after a Stop: a message lost afterwards is told too", async () => {
      const { f, computer, composer, send, tick, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      const commandId = await pressStop(f);
      await computer.host.event({ type: "command-receipt", commandId, outcome: "signalled" });
      await tick();
      await send("private answer");
      for (let i = 0; i < 20; i++) await tick();
      expect(composer().feedback).toBe(t("companion.receipt.no_answer"));
      expect(composer().value).toBe("private answer");
      stop();
    });

    it.each([true, false])("what came of a Stop stays on screen beside the silence of the message before it (answered %s)", async answered => {
      const { f, computer, composer, send, tick, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      await send("private answer");
      const commandId = await pressStop(f);
      if (answered) await computer.host.event({ type: "command-receipt", commandId, outcome: "signalled" });
      for (let i = 0; i < 30; i++) await tick();
      const silent = t("companion.receipt.no_answer");
      expect(composer().feedback).toBe(answered ? `${t("companion.receipt.signalled")} ${silent}` : silent);
      expect(composer().value).toBe("private answer");
      stop();
    });

    it("words given back after a Stop came between are meant anew", async () => {
      const { f, computer, composer, send, tick, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      await send("private answer");
      const commandId = await pressStop(f);
      await computer.host.event({ type: "command-receipt", commandId, outcome: "refused_not_running" });
      for (let i = 0; i < 9; i++) await tick();
      expect(composer().value).toBe("private answer");
      await composer().onSend();
      await settle();
      const steers = computer.acted.filter(c => c.type === "steer").map(c => c.commandId);
      expect(steers).toHaveLength(2);
      expect(steers[1]).not.toBe(steers[0]);
      stop();
    });

    it("typing on does not hide the silence: the lost words are named", async () => {
      const { computer, composer, send, tick, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      await send("private answer");
      composer().onChange("next");
      for (let i = 0; i < 8; i++) await tick();
      expect(composer().value).toBe("next");
      expect(composer().feedback).toBe(`${t("companion.receipt.no_answer")} “private answer”`);
      stop();
    });

    it("a session that ends before the message was answered: the silence is said and the words are named", async () => {
      const { computer, send, server, f, tick, show, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      await send("private answer");
      await tick();
      server.ended = true;
      await tick();
      expect(f.pollEnabled()).toBe(false);
      expect((await show()).some(n => n.children.includes(`${t("companion.receipt.no_answer")} “private answer”`))).toBe(true);
      stop();
    });

    it.each([true, false])("a session that a Stop ends: what came of the Stop and the unanswered message are both on screen (answered %s)", async answered => {
      const { f, computer, send, server, tick, show, stop } = await opened();
      await computer.host.event({ type: "turn", turnId: null });
      await tick();
      await send("private answer");
      const commandId = await pressStop(f);
      if (answered) {
        await computer.host.event({ type: "command-receipt", commandId, outcome: "signalled" });
        await tick();
      }
      server.ended = true;
      if (answered) computer.push({ type: "status", state: "ended" });
      for (let i = 0; i < 14; i++) await tick();
      expect(f.pollEnabled()).toBe(false);
      const text = `${t(answered ? "companion.receipt.signalled" : "companion.receipt.no_answer")} ${t("companion.receipt.no_answer")} “private answer”`;
      expect((await show()).some(n => n.children.includes(text))).toBe(true);
      stop();
    });

    it("a Stop pressed while the session is not opened here: what came of it is on screen", async () => {
      const { f, show, tick, stop } = await sealedScreen(true, true);
      await tick();
      await pressStop(f);
      for (let i = 0; i < 8; i++) await tick();
      const tree = await show();
      expect(tree.some(n => n.type === "CompanionSteerComposer")).toBe(false);
      expect(tree.some(n => n.children.includes(t("companion.receipt.no_answer")))).toBe(true);
      stop();
    });

    it("a computer that never answers (receipts off there, or older): the words are not offered again, it may have done them", async () => {
      const { composer, send, tick, stop } = await opened();
      await send("private answer");
      for (let i = 0; i < 10; i++) await tick();
      expect(composer().feedback).toBe(t("companion.receipt.no_answer"));
      expect(composer().value).toBe("");
      stop();
    });
  });

  it("a Yes that met a new key of the computer can be given again", async () => {
    const { phone, computer, tick, card, stop } = await sealedScreen();
    await tick();
    await (await card()).props.companion.allow();
    await settle();
    await computer.allow(phone.key);
    await computer.ask("act-1", "Run it?");
    let tree = await tick();
    const row = () => tree.find(n => n.type === "EventRow" && n.props.event.actionId === "act-1")!;
    // The key changed after this phone's last look: the sealed half no longer opens there.
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60 * 60_000);
    await computer.host.refresh();
    now.mockRestore();
    await row().props.onDecide("act-1", true);
    expect(computer.acted).toEqual([]);
    await tick(); // the phone answers the new key by itself
    expect(phone.signed).toHaveLength(2);
    tree = await tick();
    expect((await card()).props.view.step).toBe("open");
    await row().props.onDecide("act-1", true);
    expect(computer.acted).toEqual([{ type: "approve", actionId: "act-1" }]);
    stop();
  });

  it("asks about offline mode only after a tap; a join by itself waits on the card instead", async () => {
    const { phone, computer, tick, card, stop } = await sealedScreen();
    await tick();
    await (await card()).props.companion.allow();
    await settle();
    await computer.allow(phone.key);
    await tick();
    expect((await card()).props.view.step).toBe("open");
    setOfflineModeAccessor(() => true);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60 * 60_000);
    await computer.host.refresh();
    now.mockRestore();
    native.alert.mockClear();
    await tick();
    expect((await card()).props.view.step).toBe("locked");
    expect(native.alert).not.toHaveBeenCalled();
    void (await card()).props.companion.retry();
    await settle();
    expect(native.alert).toHaveBeenCalledTimes(1);
    expect(native.alert.mock.calls[0]![0]).toBe(t("offline.cloudRunTitle"));
    setOfflineModeAccessor(() => false);
    stop();
  });

  it("when the server keeps the frames back the session closes, and after that it is read from the start", async () => {
    const { phone, computer, server, tick, card, stop } = await sealedScreen();
    await tick();
    await (await card()).props.companion.allow();
    await settle();
    await computer.allow(phone.key);
    await tick();
    expect((await card()).props.view.step).toBe("open");
    server.withheld = true;
    await computer.host.event({ type: "agent-turn", summary: "kept back" });
    let tree = await tick();
    expect((await card()).props.view.step).toBe("reconnect");
    expect(tree.some(n => n.type === "CompanionSteerComposer")).toBe(false);
    server.withheld = false;
    await tick();
    (await card()).props.companion.open();
    await tick();
    tree = await tick();
    expect((await card()).props.view.step).toBe("open");
    expect(tree.filter(n => n.type === "EventRow").map(n => n.props.event.summary)).toEqual(["kept back"]);
    stop();
  });

  it("a question whose text did not come sealed can only be denied, and Stop needs no sealed channel", async () => {
    const { f, computer, tick, stop } = await sealedScreen();
    computer.push({ type: "approval-request", actionId: "act-9", kind: "shell.exec", dialogText: "Sealed approval: open it on your paired device" });
    const row = (await tick()).find(n => n.type === "EventRow")!;
    expect(row.props.sealedText).toBeNull();
    await row.props.onDecide("act-9", true);
    expect(computer.commands).toEqual([]);
    await row.props.onDecide("act-9", false);
    expect(computer.commands).toEqual([{ type: "reject", actionId: "act-9" }]);
    f.rerender().find(n => n.type === "Pressable" && n.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
    await f.alert.mock.calls.at(-1)![2].find((b: { style: string }) => b.style === "destructive").onPress();
    expect(computer.acted.at(-1)).toEqual({ type: "kill" });
    stop();
  });

  it("with AI requests blocked a sealed session is denied and stopped without a question; a Yes still asks", async () => {
    const { f, phone, computer, card, tick, stop } = await sealedScreen();
    await tick();
    await (await card()).props.companion.allow();
    await settle();
    await computer.allow(phone.key);
    await computer.ask("act-1", "Run the private command?");
    const row = (await tick()).find(n => n.type === "EventRow")!;
    const before = computer.commands.length;
    setOfflineModeAccessor(() => true);
    native.alert.mockClear();
    const yes = row.props.onDecide("act-1", true);
    await vi.waitFor(() => expect(native.alert).toHaveBeenCalledTimes(1));
    expect(native.alert.mock.calls[0]![0]).toBe(t("offline.cloudRunTitle"));
    expect(computer.commands).toHaveLength(before);
    native.alert.mock.calls[0]![2][0].onPress();
    await yes;
    expect(computer.commands).toHaveLength(before);
    native.alert.mockClear();
    await row.props.onDecide("act-1", false);
    expect(native.alert).not.toHaveBeenCalled();
    f.rerender().find(n => n.type === "Pressable" && n.props.accessibilityLabel === t("companion.kill"))!.props.onPress();
    await native.alert.mock.calls[0]![2].find((b: { style: string }) => b.style === "destructive").onPress();
    expect(native.alert).toHaveBeenCalledTimes(1); // only "end this session?"
    expect(computer.commands.slice(before)).toEqual([{ type: "reject", actionId: "act-1" }, { type: "kill" }]);
    stop();
  });

  it("the server cannot take the seal back, and a too long message is not called sent", async () => {
    const { f, phone, computer, card, tick, stop } = await sealedScreen();
    await tick();
    await (await card()).props.companion.allow();
    await settle();
    await computer.allow(phone.key);
    await tick();
    f.rerender().find(n => n.type === "CompanionSteerComposer")!.props.onChange("x".repeat(4001));
    await f.rerender().find(n => n.type === "CompanionSteerComposer")!.props.onSend();
    expect(computer.acted).toEqual([]);
    expect(f.rerender().find(n => n.type === "CompanionSteerComposer")!.props.value).toHaveLength(4001);
    const again = fixture("companion", { sealed: true, lasting: phone.relay });
    vi.spyOn(api, "listRelaySessions").mockResolvedValue({ sessions: [{ sessionId: "fixture-session", surface: "cli", status: "active", createdAt: "2026-10-16T00:00:00Z" }] });
    computer.push({ type: "agent-turn", summary: "words of the server" });
    await again.load();
    const tree = again.rerender();
    expect(tree.some(n => n.type === "EventRow")).toBe(false);
    expect(tree.some(n => n.type === "CompanionSteerComposer")).toBe(false);
    again.unmount();
    stop();
  });

  it("a session never seen sealed is said to be not private; the chat turns a sealed one away", async () => {
    vault.items.clear();
    const open = fixture("companion", { sealed: true });
    vi.spyOn(api, "listRelaySessions").mockResolvedValue({ sessions: [{ sessionId: "fixture-session", surface: "cli", status: "active", createdAt: "2026-10-16T00:00:00Z" }] });
    fetcher.mockResolvedValue(ok({ events: [event(1)], lastSeq: 1, ended: false }));
    await open.load();
    const tree = open.rerender();
    expect(tree.some(n => n.children.includes(t("sealed.notPrivate")))).toBe(true);
    expect(tree.some(n => n.type === "EventRow")).toBe(true);
    await sealedCompanion.sealedSessions(vault, { tenantId: "synthetic-tenant", userId: "synthetic-user" }).add("fixture-session");
    fetcher.mockClear();
    const chat = fixture("daemon", { sealed: true });
    await chat.load();
    expect(chat.push).toHaveBeenCalledExactlyOnceWith("/companion/fixture-session");
    const company = fixture("panel", { sealed: true });
    await company.load();
    expect(company.push).toHaveBeenCalledExactlyOnceWith("/companion/fixture-session");
    expect(fetcher).not.toHaveBeenCalled();
    expect(relayChat.isDaemonChatSession({ label: "Braavo chat · mac", sealed: true })).toBe(false);
  });

  it("switched off: nothing opts in, nothing is asked, the feed is as before", async () => {
    const { f, computer, stop } = await sealedScreen(false);
    computer.push({ type: "agent-turn", summary: "plain" });
    await f.load();
    const tree = f.rerender();
    expect(tree.filter(n => n.type === "EventRow").map(n => [n.props.event.summary, n.props.sealedText])).toEqual([["plain", undefined]]);
    expect(tree.some(n => n.type === "SealedCompanionCard")).toBe(false);
    expect(fetcher.mock.calls.map(([url]) => String(url)).join()).not.toMatch(/sealed/);
    stop();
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

describe("MOB-03 focused session list", () => {
  const page = (sessionId = "session-a") => ok({ sessions: [{ sessionId, surface: "cli", status: "active" }] });
  const list = async () => {
    const f = fixture("list");
    fetcher.mockResolvedValueOnce(page());
    await f.load();
    const row = () => f.rerender().find(n => n.type === "SessionRow");
    return { ...f, row, open: row()!.props.onPress };
  };

  it("runs the real foreground retry without a tap, then stops on unmount", async () => {
    vi.useFakeTimers();
    try {
      fetcher.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(page());
      const f = fixture("list", { timed: true });
      await vi.advanceTimersByTimeAsync(1);
      expect(f.rerender().find(n => n.type === "EmptyState")?.props.title).toBe(t("common.error"));
      await vi.advanceTimersByTimeAsync(19998);
      expect(fetcher).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2);
      expect(f.rerender().find(n => n.type === "SessionRow")?.props.disabled).toBe(false);
      f.unmount();
      await vi.advanceTimersByTimeAsync(60000);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it("only opens confirmed rows after a transient outage", async () => {
    const f = await list();
    expect(f.pollEnabled()).toBe(true);
    fetcher.mockRejectedValueOnce(new TypeError("offline"));
    await f.load();
    f.open();
    f.row()!.props.onPress();
    expect(f.push).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(page("new"));
    await f.load();
    f.open();
    f.row()!.props.onPress();
    expect(f.push.mock.calls).toEqual([["/companion/new"]]);
  });

  it.each([null, { sessionId: "../bad" }, { sessionId: "x", label: {} }])("survives a malformed recovery page %#", async row => {
    const f = await list();
    fetcher.mockResolvedValueOnce(ok({ sessions: [row] }));
    await f.load();
    expect(f.row()?.props.disabled).toBe(true);
    fetcher.mockResolvedValueOnce(page("fixed"));
    await f.load();
    expect(f.row()?.props.session.sessionId).toBe("fixed");
  });

  it.each([401, 403])("clears previously readable sessions on %i", async status => {
    const f = await list();
    vi.spyOn(api, "listRelaySessions").mockRejectedValueOnce(new ApiError(status, "denied"));
    await f.load();
    expect(f.row()).toBeUndefined();
    f.open();
    expect(f.push).not.toHaveBeenCalled();
  });

  it.each(["blur", "switch", "unmount", "replace"])("retires an old session link on %s", async reason => {
    const f = await list();
    if (reason === "switch") f.session.generation++;
    if (reason === "blur") f.navigation.blur();
    if (reason === "unmount") f.unmount();
    if (reason === "replace") { fetcher.mockResolvedValueOnce(page("new")); await f.load(); }
    f.open();
    expect(f.push).not.toHaveBeenCalled();
  });
});

describe("MOB-03 daemon chat recovery", () => {
  const chat = () => {
    const f = fixture("daemon");
    const button = (name = "send") => f.rerender().find(n => n.props.accessibilityLabel === t("relayChat." + name));
    const input = () => f.rerender().find(n => n.type === "TextInput")!;
    input().props.onChangeText("unsent");
    const read = vi.spyOn(api, "pollRelayEvents");
    const post = vi.spyOn(api, "sendRelayCommand").mockResolvedValue({ success: true });
    return { ...f, button, input, read, post };
  };
  const page = { events: [], lastSeq: 3, ended: false };
  const running = { ...page, events: [{ ...event(3), type: "status" as const, state: "running" as const }] };

  it("keeps an unconfirmed command non-retryable and accessible after reload", async () => {
    const f = chat();
    f.read.mockResolvedValue(page);
    await f.load();
    f.post.mockResolvedValueOnce({ success: false });
    f.button()!.props.onPress();
    await new Promise(resolve => setTimeout(resolve, 0));
    const history = relayChat.parseStoredSentEntries(relayChat.serializeSentEntries(f.sent()));
    const bubble = relayChat.buildDaemonChatView([], history, { ended: false }).bubbles[0];
    const file = ts.createSourceFile("chat.tsx", readFileSync(new URL("../app/companion/chat/[id].tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const fn = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "Bubble")!;
    const code = ts.transpileModule(fn.getText(file), { compilerOptions: {
      target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element",
    } }).outputText;
    const render = runInNewContext(`${code}\nBubble;`, {
      useTheme: () => ({ colors: {} }), useT: () => t,
      element: (type: string, props: Node["props"], ...children: unknown[]) => ({ type, props, children }),
      View: "View", Pressable: "Pressable", Text: "Text",
    });
    const tree = nodes(render({ bubble, onRetry: vi.fn() }));
    const press = tree.find(n => n.type === "Pressable")!;
    expect(press.props.disabled).toBe(true);
    expect(press.props.accessibilityLabel).toContain(t("companion.commandUnknown"));
    expect(tree.some(n => n.children.includes(t("companion.commandUnknown")))).toBe(true);
    expect(tree.some(n => n.children.includes(t("relayChat.notSent")))).toBe(false);
  });

  for (const action of ["send", "stop"]) {
    it.each([true, false, undefined])(`checks ${action} acknowledgement %s before refreshing`, async success => {
      const f = chat();
      f.read.mockResolvedValue(action === "stop" ? running : page);
      await f.load();
      f.post.mockResolvedValueOnce({ success: success as boolean });
      f.button(action)!.props.onPress();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(f.post).toHaveBeenCalledTimes(1);
      expect(f.rerender().some(n => n.children.includes(t("companion.commandUnknown")))).toBe(!success);
      if (action === "send") expect(!!f.sent().at(-1)?.failed).toBe(!success);
      expect(f.read).toHaveBeenCalledTimes(success ? 2 : 1);
    });
  }

  it("does not unlock on a failed first poll, keeps the draft and resumes on success", async () => {
    const f = chat();
    f.read.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(page);
    await f.load();
    expect(f.button()?.props.disabled).toBe(true);
    expect(f.rerender().some(n => n.children.includes(t("relayChat.reconnecting")))).toBe(true);
    await f.load();
    expect(f.input().props.value).toBe("unsent");
    expect(f.button()?.props.disabled).toBe(false);
    f.button()?.props.onPress();
    expect(f.post).toHaveBeenCalledTimes(1);
  });

  it.each(["outage", "blur", "account", "unmount", "ended", "running"])("retires a send on %s", async reason => {
    const f = chat();
    f.read.mockResolvedValueOnce(page);
    await f.load();
    const send = f.button()!.props.onPress;
    if (reason === "outage") {
      f.read.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(page);
      await f.load();
      expect(f.button()?.props.disabled).toBe(true);
      await f.load();
      expect(f.read.mock.calls.map(c => c[2])).toEqual([0, 3, 3]);
    }
    if (reason === "blur") f.navigation.blur();
    if (reason === "account") f.session.generation++;
    if (reason === "unmount") f.unmount();
    if (reason === "ended" || reason === "running") {
      f.read.mockResolvedValueOnce(reason === "ended" ? { ...page, ended: true } : running);
      await f.load();
    }
    send();
    expect(f.post).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404])("retires denied chat on %i and stops polling", async status => {
    const f = chat();
    f.read.mockResolvedValueOnce(page).mockRejectedValueOnce(new ApiError(status, "private"));
    await f.load();
    const send = f.button()!.props.onPress;
    await f.load();
    expect(f.input()).toBeUndefined();
    expect(f.pollEnabled()).toBe(false);
    send();
    expect(f.post).not.toHaveBeenCalled();
  });

  it("keeps a status-ended chat locked while draining its last pages", async () => {
    const f = chat();
    f.read.mockResolvedValueOnce({ ...page, events: [{ ...event(3), type: "status", state: "ended" }] })
      .mockResolvedValueOnce(page);
    await f.load();
    await f.load();
    expect(f.button()?.props.disabled).toBe(true);
    expect(f.pollEnabled()).toBe(true);
  });

  it("ignores foreign events without advancing the recovery cursor", async () => {
    const f = chat();
    f.read.mockResolvedValueOnce({ ...page, events: [{ ...event(3), sessionId: "other" }] }).mockResolvedValueOnce(page);
    await f.load();
    expect(f.button()?.props.disabled).toBe(true);
    await f.load();
    expect(f.read.mock.calls[1][2]).toBe(0);
  });

  it("does not invalidate a pending stop on continuation output, but rejects the next turn", async () => {
    const f = chat();
    f.read.mockResolvedValueOnce(running)
      .mockResolvedValueOnce({ ...page, lastSeq: 4, events: [{ ...event(4), type: "output", textB64: "YQ==" }] })
      .mockResolvedValueOnce({ ...page, lastSeq: 5, events: [{ ...event(5), type: "status", state: "idle" }] });
    let settle!: () => void;
    f.post.mockReturnValueOnce(new Promise(resolve => { settle = () => resolve({ success: true }); }));
    await f.load();
    f.button("stop")!.props.onPress();
    const retry = f.post.mock.calls[0][3]?.canReplayAfterRefresh;
    await f.load();
    expect(retry?.()).toBe(true);
    await f.load();
    expect(retry?.()).toBe(false);
    settle(); // the lock outlives the screen
    await new Promise(resolve => setTimeout(resolve, 0));
  });

  it.each([
    ["timeout", new ApiError(0, "offline"), "companion.commandUnknown"],
    ["503", new ApiError(503, "busy"), "companion.commandUnknown"],
    ["404", new ApiError(404, "gone"), "companion.commandUnknown"],
    ["401", new ApiError(401, "expired"), "companion.stopNotSent"],
    ["no success", null, "companion.commandUnknown"],
  ] as const)("says a lost Stop also after the chat was left, and sends nothing meanwhile (%s)", async (_, error, text) => {
    const f = chat();
    f.read.mockResolvedValueOnce(running).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ ...page, lastSeq: 5, events: [{ ...event(5), type: "status", state: "idle" }] });
    let settle!: () => void;
    f.post.mockReturnValueOnce(new Promise((resolve, reject) => { settle = () => error ? reject(error) : resolve({ success: false }); }));
    await f.load();
    f.button("stop")!.props.onPress();
    await f.load();
    await f.load();
    expect(f.button()!.props.disabled).toBe(true);
    f.button()!.props.onPress();
    expect(f.post).toHaveBeenCalledTimes(1);
    expect(f.input().props.value).toBe("unsent");
    f.unmount();
    settle();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.alert).toHaveBeenCalledExactlyOnceWith(t("common.error"), t(text));
  });

  it.each([[503, true], [429, false]])("a message answered with %i is unconfirmed: %s", async (status, unconfirmed) => {
    const f = chat();
    f.read.mockResolvedValue(page);
    await f.load();
    f.post.mockRejectedValueOnce(new ApiError(status, "busy"));
    f.button()!.props.onPress();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.sent().at(-1)).toMatchObject({ failed: true, unconfirmed });
  });

  const queueFull = () => new ApiError(503, "Server sentence.", "RELAY_QUEUE_FULL");

  it("says that the queue is full: nothing was sent, and the message can be sent again from its bubble", async () => {
    const f = chat();
    f.read.mockResolvedValue(page);
    await f.load();
    f.post.mockRejectedValueOnce(queueFull());
    f.button()!.props.onPress();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.sent().at(-1)).toMatchObject({ failed: true, unconfirmed: false });
    expect(f.rerender().some(n => n.children.includes(t("companion.queueFull")))).toBe(true);
    expect(f.rerender().some(n => n.children.includes(t("companion.commandUnknown")))).toBe(false);
  });

  it("with a full queue a message that may already have arrived stays unconfirmed, and this sending is said to be not sent", async () => {
    const f = fixture("daemon", { receipts: true });
    vi.spyOn(api, "pollRelayEvents").mockResolvedValue(page);
    const post = vi.spyOn(api, "sendRelayCommand").mockRejectedValueOnce(new ApiError(0, "offline")).mockRejectedValueOnce(queueFull());
    const input = () => f.rerender().find(n => n.type === "TextInput")!;
    const press = async () => {
      f.rerender().find(n => n.props.accessibilityLabel === t("relayChat.send"))!.props.onPress();
      await new Promise(resolve => setTimeout(resolve, 0));
      f.showSent();
    };
    await f.load();
    input().props.onChangeText("go");
    await press();
    await press(); // the words came back into the field: the same message again
    const ids = post.mock.calls.map(c => (c[2] as { commandId: string }).commandId);
    expect(ids).toEqual([ids[0], ids[0]]);
    expect(f.sent()).toEqual([expect.objectContaining({ failed: true, unconfirmed: true })]);
    expect(input().props.value).toBe("go");
    expect(f.rerender().some(n => n.children.includes(t("companion.queueFull")))).toBe(true);
  });

  it("says a lost Stop also when the chat was closed for this account meanwhile", async () => {
    const f = chat();
    f.read.mockResolvedValueOnce(running).mockRejectedValueOnce(new ApiError(404, "gone"));
    let fail!: () => void;
    f.post.mockReturnValueOnce(new Promise((_, reject) => { fail = () => reject(new ApiError(0, "offline")); }));
    await f.load();
    f.button("stop")!.props.onPress();
    await f.load();
    // The words in its field went with the chat: they are named.
    expect(f.alert.mock.calls).toEqual([[t("relayChat.title"), `${t("common.linkFailed")} “unsent”`]]);
    f.alert.mockClear();
    fail();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.alert).toHaveBeenCalledExactlyOnceWith(t("common.error"), t("companion.commandUnknown"));
  });

  it("retires pending stop when a newer local message takes ownership", async () => {
    const f = chat();
    f.read.mockResolvedValueOnce(running);
    await f.load();
    const stop = f.button("stop")!.props.onPress;
    f.replaceSent([{ id: "next", text: "next", kind: "message", afterSeq: 3, at: Date.now() }]);
    stop();
    expect(f.post).not.toHaveBeenCalled();
  });

  it("blocks stale stop and token-refresh replay across a lost connection", async () => {
    const f = chat();
    f.read.mockResolvedValueOnce(running).mockRejectedValueOnce(new Error("offline"));
    await f.load();
    const stop = f.button("stop")!.props.onPress;
    stop();
    expect(f.post).toHaveBeenCalledTimes(1);
    await f.load();
    expect(f.post.mock.calls[0][3]?.canReplayAfterRefresh?.()).toBe(false);
    stop();
    expect(f.post).toHaveBeenCalledTimes(1);
  });
});

describe("MOB-07 Stop after /run", () => {
  const later = (ms: number) => { const at = Date.now() + ms; return class extends Date { static now() { return at; } } as DateConstructor; };
  const status = (seq: number, state: "running" | "idle") => ({ ...event(seq), type: "status" as const, state });
  const answer = (seq: number, summary: string) => ({ ...event(seq), type: "agent-turn" as const, summary });
  const page = (lastSeq: number, ...events: unknown[]) => ({ events, lastSeq, ended: false }) as never;
  const ran = { id: "u1", text: "/run routine-a", kind: "company" as const, afterSeq: 3, at: Date.now() };
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  const open = (clock?: DateConstructor, sent = [ran]) => {
    const f = fixture("daemon", { clock, sent });
    const read = vi.spyOn(api, "pollRelayEvents");
    const post = vi.spyOn(api, "sendRelayCommand").mockResolvedValue({ success: true });
    const button = (name: string) => f.rerender().find(n => n.props.accessibilityLabel === t("relayChat." + name));
    const says = (key: string) => f.rerender().some(n => n.children.includes(t(key)));
    return { ...f, read, post, button, says };
  };
  beforeEach(() => relayChat.acceptedStops.clear());
  afterEach(() => relayChat.acceptedStops.clear());

  it("while /run waits: Stop is sent, and the screen does not call it stopped", async () => {
    const f = open();
    f.read.mockResolvedValue(page(3));
    await f.load();
    f.button("stop")!.props.onPress();
    await settle();
    expect(f.post.mock.calls.map(c => c[2])).toEqual([{ type: "kill" }]);
    expect(f.says("companion.commandRequested")).toBe(true);
    expect(f.says("relayChat.stopped")).toBe(false);
  });

  it("with AI requests blocked: Stop goes out at once and asks nothing", async () => {
    const f = open();
    f.post.mockRestore();
    f.read.mockResolvedValue(page(3));
    await f.load();
    setOfflineModeAccessor(() => true);
    fetcher.mockResolvedValue(ok({ success: true }));
    f.button("stop")!.props.onPress();
    await settle();
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([{ type: "kill" }]);
    expect(f.alert).not.toHaveBeenCalled();
  });

  it("while /run waits on a silent computer: Stop is still offered, beside Send", async () => {
    const f = open(later(relayChat.AWAIT_REPLY_TIMEOUT_MS + 1));
    f.read.mockResolvedValue(page(3));
    await f.load();
    expect(f.says("relayChat.waitingStale")).toBe(true);
    expect(f.button("send")).toBeDefined();
    f.button("stop")!.props.onPress();
    await settle();
    expect(f.post.mock.calls.map(c => c[2])).toEqual([{ type: "kill" }]);
  });

  it("while it runs, also after the chat was left and opened again: Stop is there, and the computer's answer ends the wait", async () => {
    const first = open();
    first.read.mockResolvedValue(page(4, status(4, "running")));
    await first.load();
    first.unmount();
    const f = open();
    f.read.mockResolvedValueOnce(page(4, status(4, "running")));
    await f.load();
    f.read.mockResolvedValue(page(6, answer(5, "Stopped: Morning brief"), status(6, "idle")));
    f.button("stop")!.props.onPress();
    await settle();
    expect(f.post).toHaveBeenCalledTimes(1);
    expect(f.says("companion.commandRequested")).toBe(false);
    expect(f.says("relayChat.stopUnknown")).toBe(false);
    expect(f.button("stop")).toBeUndefined();
    expect(f.rerender().filter(n => n.type === "Bubble").at(-1)!.props.bubble).toMatchObject({ text: "Stopped: Morning brief", state: "done" });
  });

  it("does not overtake a /run that is still being sent", async () => {
    const f = open(undefined, []);
    f.read.mockResolvedValue(page(3));
    await f.load();
    f.rerender().find(n => n.type === "TextInput")!.props.onChangeText("/run routine-a");
    let accept!: () => void;
    f.post.mockReturnValueOnce(new Promise(resolve => { accept = () => resolve({ success: true }); }));
    f.button("send")!.props.onPress();
    f.showSent();
    f.button("stop")!.props.onPress();
    await settle();
    expect(f.post).toHaveBeenCalledTimes(1);
    f.read.mockResolvedValue(page(4, status(4, "running")));
    await f.load();
    accept();
    await settle();
    expect(f.post.mock.calls.map(c => c[2].type)).toEqual(["steer", "kill"]);
  });

  it("an answered Stop is forgotten, so an emptied relay history does not turn it into not known", async () => {
    const f = open();
    f.read.mockResolvedValue(page(4, status(4, "running")));
    await f.load();
    f.button("stop")!.props.onPress();
    await settle();
    expect(relayChat.acceptedStops.size).toBe(1);
    f.read.mockResolvedValue(page(6, answer(5, "Stopped: Morning brief"), status(6, "idle")));
    await f.load();
    expect(relayChat.acceptedStops.size).toBe(0);
  });

  it("already finished: no Stop is offered", async () => {
    const f = open();
    f.read.mockResolvedValue(page(6, status(4, "running"), answer(5, "Morning brief: ran"), status(6, "idle")));
    await f.load();
    expect(f.button("stop")).toBeUndefined();
  });

  it("an accepted Stop nobody answers is said to be not known, in plain words, also after reopening", async () => {
    const first = open();
    first.read.mockResolvedValue(page(3));
    await first.load();
    first.button("stop")!.props.onPress();
    await settle();
    first.unmount();
    // A later "running" is not an answer: an older command line posts it when the routine ends.
    const f = open(later(relayChat.STOP_ANSWER_TIMEOUT_MS + 1_000));
    f.read.mockResolvedValueOnce(page(4, status(4, "running")));
    await f.load();
    expect(f.says("relayChat.stopUnknown")).toBe(true);
    expect(f.says("companion.commandRequested")).toBe(false);
    f.read.mockResolvedValueOnce(page(6, answer(5, "Morning brief: ran"), status(6, "idle")));
    await f.load();
    expect(f.says("relayChat.stopUnknown")).toBe(false);
  });

  it.each([
    ["lost answer", new ApiError(0, "offline")],
    ["another member's run", new ApiError(404, "Session not found")],
  ])("%s: not called stopped or requested", async (_, error) => {
    const f = open();
    f.read.mockResolvedValue(page(4, status(4, "running")));
    await f.load();
    f.post.mockRejectedValueOnce(error);
    f.button("stop")!.props.onPress();
    await settle();
    expect(f.says("companion.commandUnknown")).toBe(true);
    expect(f.says("companion.commandRequested")).toBe(false);
    expect(f.says("relayChat.stopped")).toBe(false);
    expect(relayChat.acceptedStops.size).toBe(0);
  });

  describe("with receipts (EXPO_PUBLIC_RELAY_RECEIPTS)", () => {
    const withReceipts = (sent = [ran]) => {
      const f = fixture("daemon", { sent, receipts: true });
      const read = vi.spyOn(api, "pollRelayEvents");
      const post = vi.spyOn(api, "sendRelayCommand").mockImplementation(async (_t, _s, c) => ({ success: true, commandId: (c as { commandId?: string }).commandId }));
      const button = (name: string) => f.rerender().find(n => n.props.accessibilityLabel === t("relayChat." + name));
      const says = (key: string) => f.rerender().some(n => n.children.includes(t(key)));
      const idOf = (n: number) => (post.mock.calls[n]![2] as { commandId: string }).commandId;
      const told = (seq: number, commandId: string, outcome: string) => ({ sessionId: "fixture-session", seq, ts: "2026-10-16T00:00:00Z", type: "command-receipt", commandId, outcome });
      return { ...f, read, post, button, says, idOf, told };
    };

    it("a Stop: asked, then signalled, and only the computer's own end closes it; the ids are asked for", async () => {
      const f = withReceipts();
      f.read.mockResolvedValueOnce(page(4, status(4, "running")));
      await f.load();
      expect(f.read.mock.calls[0]![3]).toMatchObject({ include: ["panel-snapshot", "turn", "command-receipt"] });
      f.button("stop")!.props.onPress();
      await settle();
      expect(f.says("companion.commandRequested")).toBe(true);
      f.read.mockResolvedValueOnce(page(5, f.told(5, f.idOf(0), "signalled")));
      await f.load();
      expect(f.says("companion.receipt.signalled")).toBe(true);
      expect(f.says("relayChat.stopped")).toBe(false);
      f.read.mockResolvedValueOnce(page(7, answer(6, "stopped"), status(7, "idle")));
      await f.load();
      expect(f.says("companion.receipt.signalled")).toBe(false);
    });

    it("a refused Stop is said to be refused, also when the turn then ends by itself", async () => {
      const f = withReceipts();
      f.read.mockResolvedValueOnce(page(4, status(4, "running")));
      await f.load();
      f.button("stop")!.props.onPress();
      await settle();
      f.read.mockResolvedValueOnce(page(6, f.told(5, f.idOf(0), "refused_not_running"), status(6, "idle")));
      await f.load();
      expect(f.says("companion.receipt.refused_not_running")).toBe(true);
    });

    it("a message sent after a Stop does not hide that nobody answered the Stop", async () => {
      const f = withReceipts([{ ...ran, at: Date.now() - relayChat.AWAIT_REPLY_TIMEOUT_MS - 1 }]);
      f.read.mockResolvedValue(page(3));
      await f.load();
      f.button("stop")!.props.onPress();
      await settle();
      f.showSent();
      f.rerender().find(n => n.type === "TextInput")!.props.onChangeText("hello");
      f.button("send")!.props.onPress();
      await settle();
      expect(f.post.mock.calls.map(c => c[2].type)).toEqual(["kill", "steer"]);
      const stopped = relayChat.acceptedStops.get([...relayChat.acceptedStops.keys()][0]!);
      expect(relayChat.stopAnswerState(stopped, [], Date.now() + relayChat.STOP_ANSWER_TIMEOUT_MS)).toBe("unknown");
    });

    it("a repeat that the server had already is said to be one", async () => {
      const f = withReceipts([]);
      f.read.mockResolvedValue(page(3));
      await f.load();
      f.post.mockRejectedValueOnce(new ApiError(0, "offline"));
      for (let i = 0; i < 2; i++) {
        f.rerender().find(n => n.type === "TextInput")!.props.onChangeText("continue");
        if (i) f.post.mockImplementationOnce(async (_t, _s, c) => ({ success: true, duplicate: true, commandId: (c as { commandId: string }).commandId }));
        f.button("send")!.props.onPress();
        await settle();
        f.showSent();
      }
      expect(f.idOf(1)).toBe(f.idOf(0));
      expect(f.says("companion.receipt.duplicate")).toBe(true);
    });

    const sendWords = async (f: ReturnType<typeof withReceipts>, words?: string) => {
      if (words !== undefined) f.rerender().find(n => n.type === "TextInput")!.props.onChangeText(words);
      f.button("send")!.props.onPress();
      await settle();
      f.showSent();
    };
    const field = (f: ReturnType<typeof withReceipts>) => f.rerender().find(n => n.type === "TextInput")!.props;

    /** What a restarted app reads of the thread as it is saved now. */
    const reopened = (f: { sent: () => relayChat.LocalChatEntry[] }) =>
      relayChat.buildDaemonChatView([event(9)], relayChat.parseStoredSentEntries(relayChat.serializeSentEntries(f.sent()), true)).bubbles;

    it.each(["taken", "lost", "refused"])("a message is saved as being sent until its request settles (%s): found again before that, its result is unknown", async how => {
      const f = withReceipts([]);
      f.read.mockResolvedValue(page(3));
      await f.load();
      let settleSend!: () => void;
      f.post.mockImplementationOnce((_t, _s, c) => new Promise((resolve, reject) => {
        settleSend = () => how === "taken" ? resolve({ success: true, commandId: (c as { commandId: string }).commandId }) : reject(new ApiError(how === "lost" ? 0 : 409, "no"));
      }));
      await sendWords(f, "hello");
      expect(reopened(f)).toMatchObject([{ text: "hello", failed: true, unconfirmed: true }]);
      settleSend();
      await settle();
      expect(f.sent()[0]).not.toHaveProperty("sending");
      expect(reopened(f)).toMatchObject([{ text: "hello", failed: how !== "taken" }]);
    });

    it("an answer that is read before the request settles stands, also after a restart", async () => {
      const f = withReceipts([]);
      f.read.mockResolvedValueOnce(page(3));
      await f.load();
      f.post.mockImplementationOnce(() => new Promise(() => {}));
      await sendWords(f, "hello");
      f.read.mockResolvedValueOnce(page(4, f.told(4, f.idOf(0), "written")));
      await f.load();
      expect(reopened(f)).toMatchObject([{ text: "hello", failed: false, receipt: "written" }]);
    });

    it("a chat that ended while the message was on its way is not saved again", async () => {
      const f = withReceipts([]);
      f.read.mockResolvedValueOnce(page(3));
      await f.load();
      let accept!: () => void;
      f.post.mockImplementationOnce(() => new Promise(resolve => { accept = () => resolve({ success: true }); }));
      await sendWords(f, "hello");
      f.read.mockResolvedValueOnce({ events: [], lastSeq: 4, ended: true });
      await f.load();
      const thread = f.sent();
      accept();
      await settle();
      expect(f.sent()).toBe(thread);
    });

    it("with the switch off nothing is marked", async () => {
      const f = fixture("daemon", { sent: [] });
      vi.spyOn(api, "pollRelayEvents").mockResolvedValue(page(3));
      vi.spyOn(api, "sendRelayCommand").mockImplementation(() => new Promise(() => {}));
      await f.load();
      f.rerender().find(n => n.type === "TextInput")!.props.onChangeText("hello");
      f.rerender().find(n => n.props.accessibilityLabel === t("relayChat.send"))!.props.onPress();
      await settle();
      expect(f.sent()).toHaveLength(1);
      expect(f.sent()[0]).not.toHaveProperty("sending");
    });

    it("words without an answer come back into the field: sent from there the same message, typed anew a new one", async () => {
      for (const anew of [false, true]) {
        const f = withReceipts([]);
        f.read.mockResolvedValue(page(3));
        await f.load();
        f.post.mockRejectedValueOnce(new ApiError(0, "offline"));
        await sendWords(f, "continue");
        expect(field(f).value).toBe("continue");
        if (anew) { field(f).onChangeText(""); await sendWords(f, "continue"); } else await sendWords(f);
        expect(f.idOf(1) === f.idOf(0)).toBe(!anew);
        expect(f.sent()).toHaveLength(anew ? 2 : 1);
        f.post.mockClear();
      }
    });

    it("words that came back leave the field when the computer says that it has them, and what was typed since stays", async () => {
      for (const since of ["", "next"]) {
        const f = withReceipts([]);
        f.read.mockResolvedValueOnce(page(3));
        await f.load();
        f.post.mockRejectedValueOnce(new ApiError(0, "offline"));
        await sendWords(f, "continue");
        if (since) field(f).onChangeText(since);
        f.read.mockResolvedValueOnce(page(4, f.told(4, f.idOf(0), "written")));
        await f.load();
        expect(field(f).value).toBe(since);
        f.post.mockClear();
      }
    });

    it("a chat that is refused names the words that stood in its field, and the chat", async () => {
      const f = withReceipts([]);
      f.read.mockResolvedValueOnce(page(3)).mockRejectedValueOnce(new ApiError(403, "private"));
      await f.load();
      field(f).onChangeText("half a thought");
      f.rerender();
      await f.load();
      expect(f.alert.mock.calls).toEqual([[t("relayChat.title"), expect.stringContaining("“half a thought”")]]);
    });

    it.each([401, 403, 404])("a message refused with %i before the chat itself is refused: its words are named when the thread goes", async status => {
      for (const since of ["", "next"]) {
        const f = withReceipts([]);
        f.read.mockResolvedValueOnce(page(3)).mockRejectedValueOnce(new ApiError(status, "private"));
        await f.load();
        f.post.mockRejectedValueOnce(new ApiError(status, "no"));
        await sendWords(f, "refused words");
        expect(f.sent().at(-1)).toMatchObject({ text: "refused words", failed: true }); // still in the thread
        expect(f.alert).not.toHaveBeenCalled();
        if (since) field(f).onChangeText(since);
        f.rerender();
        await f.load();
        expect(f.alert.mock.calls.map(c => c[1])).toEqual([expect.stringContaining("“refused words”"), ...(since ? [expect.stringContaining("“next”")] : [])]);
        f.alert.mockClear();
        f.post.mockClear();
      }
    });

    it.each(["taken up again", "answered"])("a refused message that was %s is not named as lost beside it", async then => {
      const f = withReceipts([]);
      f.read.mockResolvedValueOnce(page(3));
      await f.load();
      f.post.mockRejectedValueOnce(new ApiError(403, "no"));
      await sendWords(f, "refused words");
      if (then === "answered") {
        f.read.mockResolvedValueOnce(page(4, f.told(4, f.idOf(0), "written")));
        await f.load();
      } else f.rerender().find(n => n.props.onRetry)!.props.onRetry("refused words");
      f.rerender();
      f.read.mockRejectedValueOnce(new ApiError(403, "private"));
      await f.load();
      expect(f.alert).toHaveBeenCalledTimes(then === "answered" ? 0 : 1);
    });

    it.each([[0, "companion.commandUnknown"], [403, null]] as const)("a message on its way when the chat is refused is named once when it fails too (%i)", async (status, why) => {
      const f = withReceipts([]);
      f.read.mockResolvedValueOnce(page(3)).mockRejectedValueOnce(new ApiError(403, "private"));
      await f.load();
      let fail!: () => void;
      f.post.mockReturnValueOnce(new Promise((_, reject) => { fail = () => reject(new ApiError(status, "no")); }));
      field(f).onChangeText("on its way");
      f.button("send")!.props.onPress();
      await settle();
      f.rerender();
      await f.load();
      expect(f.alert).not.toHaveBeenCalled(); // it may still arrive
      fail();
      await settle();
      expect(f.alert.mock.calls).toEqual([[t("relayChat.title"), expect.stringContaining("“on its way”")]]);
      if (why) expect(f.alert.mock.calls[0]![1]).toContain(t(why));
    });

    it("a refused message is marked with the computer's reason and can be sent again", async () => {
      const f = withReceipts([]);
      f.read.mockResolvedValueOnce(page(3));
      await f.load();
      f.rerender().find(n => n.type === "TextInput")!.props.onChangeText("hello");
      f.button("send")!.props.onPress();
      await settle();
      expect(f.sent().at(-1)).toMatchObject({ text: "hello", commandId: f.idOf(0) });
      f.read.mockResolvedValueOnce(page(4, f.told(4, f.idOf(0), "refused_busy")));
      await f.load();
      expect(f.sent().at(-1)).toMatchObject({ failed: true, unconfirmed: false, receipt: "refused_busy" });
    });

    it("a send without an answer is corrected by the computer's receipt", async () => {
      const f = withReceipts([]);
      f.read.mockResolvedValueOnce(page(3));
      await f.load();
      f.post.mockRejectedValueOnce(new ApiError(0, "offline"));
      f.rerender().find(n => n.type === "TextInput")!.props.onChangeText("hello");
      f.button("send")!.props.onPress();
      await settle();
      expect(f.sent().at(-1)).toMatchObject({ failed: true, unconfirmed: true });
      f.read.mockResolvedValueOnce(page(4, f.told(4, f.idOf(0), "written")));
      await f.load();
      expect(f.sent().at(-1)).not.toHaveProperty("failed");
      expect(f.sent().at(-1)).toMatchObject({ receipt: "written" });
    });

    it.each(["no to the offline question", "a refusal of the repeat"])("a message without an answer keeps its bubble and its id after %s", async why => {
      const f = withReceipts([]);
      f.read.mockResolvedValue(page(3));
      await f.load();
      const type = (text: string) => f.rerender().find(n => n.type === "TextInput")!.props.onChangeText(text);
      f.post.mockRejectedValueOnce(new ApiError(0, "offline"));
      type("continue");
      f.button("send")!.props.onPress();
      await settle();
      const [lost] = f.sent();
      expect(lost).toMatchObject({ failed: true, unconfirmed: true, commandId: f.idOf(0) });
      f.showSent();
      type("continue");
      if (why.startsWith("no")) {
        f.post.mockRejectedValueOnce(new OfflineBlockedError("/relay/sessions/session-a/commands"));
        native.alert.mockClear();
        f.button("send")!.props.onPress();
        await vi.waitFor(() => expect(native.alert).toHaveBeenCalledTimes(1));
        native.alert.mock.calls[0]![2][0].onPress();
        await settle();
        expect(f.sent()).toEqual([lost]);
        // The words are back in the field; they stay that message however long it takes.
        const now = Date.now() + 5 * 60_000;
        vi.spyOn(Date, "now").mockImplementation(() => now);
      } else {
        f.post.mockRejectedValueOnce(new ApiError(429, "too many"));
        f.button("send")!.props.onPress();
        await settle();
        expect(f.sent()).toEqual([expect.objectContaining({ failed: true, unconfirmed: true, commandId: f.idOf(0) })]);
        type("continue");
      }
      f.showSent();
      f.button("send")!.props.onPress();
      await settle();
      expect(f.idOf(f.post.mock.calls.length - 1)).toBe(f.idOf(0));
      expect(f.sent()).toHaveLength(1);
    });
  });

  it("a Stop of one account is not told to another", async () => {
    const f = open();
    f.read.mockResolvedValue(page(4, status(4, "running")));
    await f.load();
    f.button("stop")!.props.onPress();
    await settle();
    expect([...relayChat.acceptedStops.keys()]).toEqual([protocol.companionScopeKey(f.session, "fixture-session")]);
    const other = fixture("daemon", { generation: 77, sent: [ran] });
    await other.load();
    expect(other.rerender().some(n => n.children.includes(t("companion.commandRequested")))).toBe(false);
  });
});

describe("MOB-03 desktop account diagnosis", () => {
  const row = (sessionId: string, surface = "desktop", status = "active") =>
    ({ sessionId, surface, status, label: "private-host", cwd: "/private/folder" });
  const visible = (f: ReturnType<typeof fixture>) =>
    f.rerender().filter(n => n.type === "Text").flatMap(n => n.children).join(" ");
  const page = (...sessions: ReturnType<typeof row>[]) => ok({ sessions });

  function paired() {
    const abort = new AbortController();
    const phone = { userId: "synthetic-user", tenantId: "synthetic-tenant", generation: 1,
      signal: abort.signal, active: vi.fn(() => true), enrolled: vi.fn(() => true), handle: vi.fn(() => null) };
    const opts = { diagnosis: true, phone };
    const f = fixture("list", opts);
    const refresh = async () => { fetcher.mockResolvedValueOnce(page()); await f.load(); };
    return { f, opts, abort, refresh, phone };
  }

  it("waits for fresh records on foreground and ignores an enrollment replaced during a read", async () => {
    const { f, refresh, phone, opts } = paired();
    await refresh();
    expect(visible(f)).toContain(t("pair.enrolled"));
    f.changeAppState("background");
    f.changeAppState("active");
    expect(visible(f)).not.toContain(t("pair.enrolled"));
    const pending = refresh();
    opts.phone = { ...phone };
    f.rerender();
    await pending;
    expect(visible(f)).not.toContain(t("pair.enrolled"));
    await refresh();
    expect(visible(f)).toContain(t("pair.enrolled"));
  });

  it.each(["cancel", "expiry", "generation", "tenant", "account", "replacement", "blur"])(
    "retires enrollment on %s without waiting for another poll", async reason => {
      const { f, opts, abort, refresh, phone } = paired();
      await refresh();
      expect(visible(f)).toContain(t("pair.enrolled"));
      expect(visible(f)).not.toContain(t("companion.unverified"));
      if (reason === "cancel") abort.abort();
      if (reason === "expiry") phone.active.mockReturnValue(false);
      if (reason === "generation") f.session.generation++;
      if (reason === "tenant") f.session.tenantId = "other";
      if (reason === "account") f.session.userId = "other";
      if (reason === "replacement") opts.phone = { ...phone };
      if (reason === "blur") f.navigation.blur();
      expect(visible(f)).not.toContain(t("pair.enrolled"));
      expect(phone.handle).not.toHaveBeenCalled();
    });

  it.each([new TypeError("offline"), new ApiError(408, "timeout"), new ApiError(403, "denied")])(
    "requires enrollment and a successful list recovery %#", async error => {
      const { f, refresh, phone } = paired();
      phone.enrolled.mockReturnValue(false);
      await refresh();
      expect(visible(f)).toContain(t("companion.unverified"));
      phone.enrolled.mockReturnValue(true);
      expect(visible(f)).not.toContain(t("pair.enrolled"));
      await refresh();
      expect(visible(f)).toContain(t("pair.enrolled"));
      vi.spyOn(api, "listRelaySessions").mockRejectedValueOnce(error);
      await f.load();
      expect(visible(f)).not.toContain(t("pair.enrolled"));
      await refresh();
      expect(visible(f)).toContain(t("pair.enrolled"));
    });

  it("keeps the new surface off by default", async () => {
    const f = fixture("list");
    fetcher.mockResolvedValueOnce(page(row("d"))); await f.load();
    expect(visible(f)).not.toContain(t("companion.recordCheck", { desktop: 1, cli: 0 }));
  });

  it.each([{ sessions: [] }, { sessions: [row("old", "desktop", "ended")] }, { sessions: [row("cli", "cli")] }])("guides a missing desktop without inferring an account mismatch %#", async ({ sessions }) => {
    const f = fixture("list", { diagnosis: true });
    fetcher.mockResolvedValueOnce(page(...sessions)); await f.load();
    expect(visible(f)).toContain(t("companion.checkDesktop"));
    expect(visible(f)).not.toContain("private");
  });

  it("uses only current open records and drops the counts on outage, denial or blur", async () => {
    const f = fixture("list", { diagnosis: true });
    const numbers = t("companion.recordCheck", { desktop: 1, cli: 2 });
    fetcher.mockResolvedValueOnce(page(row("old", "desktop", "ended"), row("d"), row("a", "cli"), row("b", "cli")));
    await f.load();
    expect(visible(f)).toContain(numbers);
    expect(visible(f)).not.toContain(t("companion.checkDesktop"));
    expect(visible(f)).not.toContain("private");
    fetcher.mockRejectedValueOnce(new TypeError("offline")); await f.load();
    expect(visible(f)).not.toContain(numbers);
    expect(visible(f)).not.toContain(t("companion.checkDesktop"));
    expect(visible(f)).not.toContain(t("companion.summary", { total: "4", running: "3" }));
    vi.spyOn(api, "listRelaySessions").mockRejectedValueOnce(new ApiError(403, "private"));
    await f.load();
    expect(visible(f)).toContain(t("companion.accountDenied"));
    fetcher.mockResolvedValueOnce(page(row("d"))); await f.load();
    expect(visible(f)).not.toContain(t("companion.accountDenied"));
    f.navigation.blur();
    expect(visible(f)).not.toContain(t("companion.recordCheck", { desktop: 1, cli: 0 }));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe("MOB-03 company controls", () => {
  const page = (seq = 1, id = "routine-a"): protocol.RelayEventsPoll => ({
    lastSeq: seq, ended: false, events: [{
      ...event(seq), type: "panel-snapshot", company: { name: "workspace" },
      agents: [{ id: "agent", name: "Agent", role: "Research", managerId: null, model: null, status: "idle", effort: null, runsThisMonth: 0 }],
      routines: [{ id, name: "Watch", agentId: "agent", nextFireAt: null, lastOutcome: null }],
      month: { inputTokens: 0, outputTokens: 0 },
    }],
  });
  it.each([undefined, true])("gates the idle panel mascot on an actual team (%s)", async mascot => {
    const f = fixture("panel", { mascot });
    const empty = page(2);
    for (const e of empty.events) if (e.type === "panel-snapshot") e.agents = [];
    vi.spyOn(api, "pollRelayEvents").mockResolvedValueOnce(page()).mockResolvedValueOnce(empty);
    const marks = () => f.rerender().filter(n => n.type === "BrandMascot");
    expect(marks()).toHaveLength(0);
    await f.load();
    expect(marks()).toHaveLength(mascot ? 1 : 0);
    if (mascot) expect(marks()[0]?.props).toMatchObject({ state: "idle", size: 32 });
    await f.load();
    expect(marks()).toHaveLength(0);
  });

  const company = async () => {
    const f = fixture("panel");
    const read = vi.spyOn(api, "pollRelayEvents").mockResolvedValueOnce(page());
    const post = vi.spyOn(api, "sendRelayCommand").mockResolvedValue({ success: true });
    await f.load();
    const button = (name = "Run") => f.rerender().find(n => n.props.label === t("relayPanel.action" + name))?.props;
    const run = button()!.onPress, pause = button("Pause")!.onPress;
    return { ...f, button, run, pause, read, post };
  };

  it.each(["blur", "owner", "unmount", "replacement", "outage", "consent", "ended"])("retires detached routine and pause after %s", async change => {
    const f = await company();
    if (change === "blur") f.navigation.blur();
    if (change === "owner") f.session.generation++;
    if (change === "unmount") f.unmount();
    if (change === "consent") f.store.aiConsentAt = null;
    if (change === "replacement") { f.read.mockResolvedValueOnce(page(2, "routine-b")); await f.load(); }
    if (change === "ended") { f.read.mockResolvedValueOnce({ ...page(2), ended: true }); await f.load(); }
    if (change === "outage") { f.read.mockRejectedValueOnce(new Error("offline")); await f.load(); }
    f.run(); f.pause();
    expect(f.post).not.toHaveBeenCalled();
  });

  it("runs no action while a Stop of the session is on its way", async () => {
    const f = await company(), key = protocol.companionScopeKey(f.session, "fixture-session");
    protocol.stopsOnTheWay.add(key);
    try {
      expect(f.button()!.disabled).toBe(true);
      f.run(); f.pause();
      expect(f.post).not.toHaveBeenCalled();
    } finally { protocol.stopsOnTheWay.delete(key); }
    f.run();
    expect(f.post).toHaveBeenCalledTimes(1);
    expect(f.post.mock.calls[0][3]?.canReplayAfterRefresh?.()).toBe(true);
    protocol.stopsOnTheWay.add(key);
    try { expect(f.post.mock.calls[0][3]?.canReplayAfterRefresh?.()).toBe(false); } finally { protocol.stopsOnTheWay.delete(key); }
  });

  it("a button pressed in the company panel is saved as being sent until its request settles", async () => {
    const f = fixture("panel", { receipts: true });
    vi.spyOn(api, "pollRelayEvents").mockResolvedValue(page());
    let accept!: () => void;
    vi.spyOn(api, "sendRelayCommand").mockImplementationOnce(() => new Promise(resolve => { accept = () => resolve({ success: true }); }));
    await f.load();
    f.rerender().find(n => n.props.label === t("relayPanel.actionRun"))!.props.onPress();
    await new Promise(r => setTimeout(r, 0));
    expect(f.sent()).toMatchObject([{ kind: "company", sending: true }]);
    accept();
    await new Promise(r => setTimeout(r, 0));
    expect(f.sent()).toHaveLength(1);
    expect(f.sent()[0]).not.toHaveProperty("sending");
  });

  it("with receipts, a repeated action that is not sent leaves the unanswered one and its id in the chat", async () => {
    const f = fixture("panel", { receipts: true });
    vi.spyOn(api, "pollRelayEvents").mockResolvedValue(page());
    const post = vi.spyOn(api, "sendRelayCommand").mockRejectedValueOnce(new ApiError(0, "offline"))
      .mockRejectedValueOnce(new OfflineBlockedError("/relay/sessions/session-a/commands")).mockRejectedValueOnce(new ApiError(429, "too many"));
    await f.load();
    const run = async () => { f.rerender().find(n => n.props.label === t("relayPanel.actionRun"))!.props.onPress(); await new Promise(r => setTimeout(r, 0)); f.showSent(); };
    await run();
    const [lost] = f.sent();
    expect(lost).toMatchObject({ failed: true, unconfirmed: true });
    native.alert.mockClear();
    await run();
    expect(native.alert).toHaveBeenCalledTimes(1);
    native.alert.mock.calls[0]![2][0].onPress();
    await new Promise(r => setTimeout(r, 0));
    expect(f.sent()).toEqual([lost]);
    f.showSent();
    await run();
    expect(post).toHaveBeenCalledTimes(3);
    expect(f.sent()).toEqual([expect.objectContaining({ failed: true, unconfirmed: true, commandId: lost!.commandId })]);
    post.mockImplementationOnce(async (_t, _s, c) => ({ success: true, duplicate: true, commandId: (c as { commandId: string }).commandId }));
    f.push.mockClear();
    await run();
    expect(post).toHaveBeenCalledTimes(4);
    expect(new Set(post.mock.calls.map(c => (c[2] as { commandId: string }).commandId)).size).toBe(1);
    // The server had it already: nothing was started a second time, and that is said here.
    expect(f.rerender().some(n => n.children.includes(t("companion.receipt.duplicate")))).toBe(true);
    expect(f.push).not.toHaveBeenCalled();
  });

  it("says that the queue is full when a company action is not sent", async () => {
    const f = await company();
    f.post.mockRejectedValueOnce(new ApiError(503, "Server sentence.", "RELAY_QUEUE_FULL"));
    f.run();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.sent().at(-1)).toMatchObject({ failed: true, unconfirmed: false });
    expect(f.rerender().some(n => n.children.includes(t("companion.queueFull")))).toBe(true);
    expect(f.rerender().some(n => n.children.includes(t("companion.commandUnknown")))).toBe(false);
  });

  it("with a full queue a repeated company action stays unconfirmed, and this sending is said to be not sent", async () => {
    const f = fixture("panel", { receipts: true });
    vi.spyOn(api, "pollRelayEvents").mockResolvedValue(page());
    const post = vi.spyOn(api, "sendRelayCommand").mockRejectedValueOnce(new ApiError(0, "offline"))
      .mockRejectedValueOnce(new ApiError(503, "Server sentence.", "RELAY_QUEUE_FULL"));
    await f.load();
    const run = async () => { f.rerender().find(n => n.props.label === t("relayPanel.actionRun"))!.props.onPress(); await new Promise(r => setTimeout(r, 0)); f.showSent(); };
    await run();
    await run(); // the same button again: the same command
    const ids = post.mock.calls.map(c => (c[2] as { commandId: string }).commandId);
    expect(ids).toEqual([ids[0], ids[0]]);
    expect(f.sent()).toEqual([expect.objectContaining({ failed: true, unconfirmed: true })]);
    expect(f.rerender().some(n => n.children.includes(t("companion.queueFull")))).toBe(true);
  });

  it("locks cached actions offline, resumes with the new routine, and coalesces two fast taps", async () => {
    const f = await company();
    f.read.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(page(2, "routine-b"));
    await f.load();
    expect(f.button()?.disabled).toBe(true);
    await f.load();
    const fresh = f.button()!;
    expect(fresh.disabled).toBe(false);
    fresh.onPress(); fresh.onPress();
    expect(f.post).toHaveBeenCalledTimes(1);
    expect(f.post.mock.calls[0][2]).toEqual({ type: "steer", message: "/run routine-b" });
    await vi.waitFor(() => expect(f.push).toHaveBeenCalledTimes(1));
  });

  it("drops the panel on denial and never unlocks from foreign events", async () => {
    const f = await company();
    const foreign = page(2);
    foreign.events[0].sessionId = "elsewhere";
    f.read.mockResolvedValueOnce(foreign).mockRejectedValueOnce(new ApiError(403, "denied"));
    await f.load();
    expect(f.button()?.disabled).toBe(true);
    await f.load();
    expect(f.read.mock.calls[2][2]).toBe(1);
    expect(f.button()).toBeUndefined();
    expect(f.pollEnabled()).toBe(false);
  });

  it.each(["replace", "blur", "consent", "account", "unchanged"])("checks the original target after an offline prompt: %s", async change => {
    const f = await company();
    f.post.mockRejectedValueOnce(new OfflineBlockedError("/relay/sessions/fixture-session/commands"));
    f.run();
    await vi.waitFor(() => expect(f.alert).toHaveBeenCalledOnce());
    if (change === "replace") { f.read.mockResolvedValueOnce(page(2, "changed")); await f.load(); }
    if (change === "blur") f.navigation.blur();
    if (change === "consent") f.store.aiConsentAt = null;
    if (change === "account") f.session.generation++;
    f.alert.mock.calls[0][2][1].onPress();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.post).toHaveBeenCalledTimes(change === "unchanged" ? 2 : 1);
    expect(f.push).toHaveBeenCalledTimes(change === "unchanged" ? 1 : 0);
  });

  it("removes the panel if the command itself loses access", async () => {
    const f = await company();
    f.post.mockRejectedValueOnce(new ApiError(403, "denied"));
    f.run();
    await vi.waitFor(() => expect(f.button()).toBeUndefined());
    expect(f.pollEnabled()).toBe(false);
  });

  it.each([false, undefined])("requires a positive command acknowledgement, received %s", async success => {
    const f = await company();
    f.post.mockResolvedValueOnce({ success: success as boolean });
    f.run();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(f.push).not.toHaveBeenCalled();
    expect(f.sent().at(-1)).toMatchObject({ failed: true, unconfirmed: true });
    expect(f.post).toHaveBeenCalledTimes(1);
  });

  it.each(["future", "old", "duplicate", "collision", "fraction"])("rejects a %s snapshot before advancing", async reason => {
    const f = await company();
    const bad = page(2);
    if (reason === "future") bad.events[0].seq = 99;
    if (reason === "old") bad.events[0].seq = 1;
    if (reason === "duplicate") bad.events.push(...page(2, "other").events);
    if (reason === "collision") bad.events.unshift(event(2));
    if (reason === "fraction") bad.events[0].seq = 1.5;
    f.read.mockResolvedValueOnce(bad).mockResolvedValueOnce(page(3, "correct"));
    await f.load();
    expect(f.button()?.disabled).toBe(true);
    await f.load();
    expect(f.read.mock.calls[2][2]).toBe(1);
    f.button()!.onPress();
    expect(f.post.mock.calls[0][2]).toEqual({ type: "steer", message: "/run correct" });
  });

  it("does not skip an invalid panel while reusing a cached target", async () => {
    const f = await company();
    const malformed = page(2);
    Object.assign(malformed.events[0], { routines: null });
    f.read.mockResolvedValueOnce(malformed).mockResolvedValueOnce(page(2));
    await f.load();
    expect(f.button()?.disabled).toBe(true);
    await f.load();
    expect(f.read.mock.calls[2][2]).toBe(1);
    expect(f.button()?.disabled).toBe(false);
  });

  it("prevents token refresh replay and late navigation after leaving", async () => {
    const f = await company();
    let finish!: () => void;
    f.post.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ success: true }); }));
    f.pause();
    const retry = f.post.mock.calls[0][3]?.canReplayAfterRefresh;
    expect(retry?.()).toBe(true);
    f.navigation.blur();
    finish();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(retry?.()).toBe(false);
    expect(f.push).not.toHaveBeenCalled();
  });
});

describe("MOB-04 server observation", () => {
  const visible = (f: ReturnType<typeof fixture>) => f.rerender().some(n => n.children.includes("Running on the server"));
  const live = { ...run, executionHost: "server" };
  it.each([{}, { executionHost: "computer" }, { executionHost: "unknown" },
    { executionHost: "server " }, { ...live, status: "PAUSED" }, { ...live, id: "other" }])("retires prior evidence on %j", async row => {
    const f = fixture("run", { location: true });
    fetcher.mockResolvedValueOnce(ok(live));
    await f.load();
    expect(visible(f)).toBe(true);
    expect(fetcher.mock.calls[0][1].cache).toBe("no-store");
    fetcher.mockResolvedValueOnce(ok({ ...run, ...row }));
    await f.load();
    expect(visible(f)).toBe(false);
    f.unmount();
  });
  it("hides by default and drops on failed refresh, blur and timeout", async () => {
    vi.useFakeTimers();
    try {
      fetcher.mockResolvedValue(ok(live));
      const off = fixture("run");
      await off.load();
      expect(visible(off)).toBe(false);
      const f = fixture("run", { location: true });
      await f.load();
      expect(visible(f)).toBe(true);
      vi.advanceTimersByTime(60000);
      expect(visible(f)).toBe(false);
      await f.load();
      expect(visible(f)).toBe(true);
      f.navigation.blur();
      expect(visible(f)).toBe(false);
      await f.load();
      fetcher.mockRejectedValueOnce(new Error("offline"));
      await f.load();
      expect(visible(f)).toBe(false);
      f.unmount();
    } finally { vi.useRealTimers(); }
  });
});

describe("MOB-06 b host line and spend-stop notice, both observation flags OFF", () => {
  const has = (f: ReturnType<typeof fixture>, type: string) => f.rerender().some(n => n.type === type);
  const failed = { ...run, status: "FAILED", companyId: "co-1", spendStop: { code: "SPEND_STOPPED", scope: "company", raiseCompanyId: "co-1" } };
  it("a read that started before a background trip does not light the lines when it lands after the return", async () => {
    let release!: (v: unknown) => void;
    fetcher.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const f = fixture("run");
    const pending = f.load();
    f.changeAppState("background");
    f.changeAppState("active");
    release(ok(failed));
    await pending;
    expect(has(f, "RunHostLine")).toBe(false);
    expect(has(f, "SpendStopNotice")).toBe(false);
    f.unmount();
  });
  it("shows both from a fresh read and drops them on blur, background, failed refresh and lease end", async () => {
    vi.useFakeTimers();
    try {
      fetcher.mockResolvedValue(ok(failed));
      const f = fixture("run");
      expect(has(f, "RunHostLine")).toBe(false);
      await f.load();
      expect(has(f, "RunHostLine")).toBe(true);
      expect(has(f, "SpendStopNotice")).toBe(true);
      vi.advanceTimersByTime(60000);
      expect(has(f, "RunHostLine")).toBe(false);
      await f.load();
      expect(has(f, "SpendStopNotice")).toBe(true);
      f.navigation.blur();
      expect(has(f, "RunHostLine")).toBe(false);
      await f.load();
      f.changeAppState("background");
      expect(has(f, "RunHostLine")).toBe(false);
      f.changeAppState("active");
      await f.load();
      expect(has(f, "RunHostLine")).toBe(true);
      fetcher.mockRejectedValueOnce(new Error("offline"));
      await f.load();
      expect(has(f, "RunHostLine")).toBe(false);
      expect(has(f, "SpendStopNotice")).toBe(false);
      f.unmount();
    } finally { vi.useRealTimers(); }
  });
});

describe("MAL-09 observations", () => {
  const row = { model: "deepseek-chat", keySource: "byok-default", payer: "tenant" };
  const evidence = { version: "run-cost-source.v1", status: "observed", sources: [row] };
  const data = { ...run, costAttribution: evidence };
  const words = (f: ReturnType<typeof fixture>) => f.rerender().flatMap(n => n.children.filter(c => typeof c === "string")).join(" ");
  it.each([undefined, null, {}, { ...evidence, version: "old" }, { ...evidence, status: "unknown" },
    { ...evidence, sources: Array(17).fill(row) },
    ...[null, { ...row, model: "deepseek-chat-private" }, { ...row, key: "private" },
      { ...row, keySource: "unknown" }, { ...row, payer: "private" }].map(source => ({ ...evidence, sources: [source] })),
  ])("rejects absent or invalid evidence %#", value => expect(observedSources(value)).toEqual([]));
  it("accepts fallback and does not fill in unknown fields", () => {
    const sources = [{ ...row, keySource: "byok-fallback", payer: "unknown" },
      { model: "unknown", keySource: "byok-default", payer: "unknown" }];
    expect(observedSources({ ...evidence, sources })).toEqual(sources);
  });
  it("isolates the gate, retires expired, blurred and replaced observations", async () => {
    vi.useFakeTimers();
    try {
      fetcher.mockResolvedValue(ok(data));
      const off = fixture("run");
      await off.load();
      expect(words(off)).not.toContain(row.model);
      const f = fixture("run", { costs: true });
      await f.load();
      expect(words(f)).toContain(row.model);
      expect(words(f)).toContain("not an invoice");
      expect(words(f)).toContain("Default BYOK");
      expect(words(f)).toContain("Workspace");
      vi.advanceTimersByTime(60000);
      expect(words(f)).not.toContain(row.model);
      await f.load();
      f.navigation.blur();
      expect(words(f)).not.toContain(row.model);
      for (const next of [run, { ...data, id: "other" }]) {
        await f.load();
        fetcher.mockResolvedValueOnce(ok(next));
        await f.load();
        expect(words(f)).not.toContain(row.model);
      }
      f.unmount();
    } finally { vi.useRealTimers(); }
  });
});

describe("MOB-04 computer assignment", () => {
  it("renders only the current attempt and open membership until lease expiry", async () => {
    vi.useFakeTimers();
    const f = fixture("run", { location: true });
    const sessionId = "ae51ca13-f9cb-4230-b31c-2f52db9a8035";
    const step = { id: "s", name: "Step", stepIndex: 0, status: "RUNNING", startedAt: new Date().toISOString() };
    const assignment = { sessionId, revision: 3, runId: run.id, stepId: step.id, startedAt: step.startedAt,
      computer: "123456abcdef", ttlMs: 2500 };
    const session = { operation: "replace", version: "work-session-usage.v1", sessionId, revision: 3,
      closed: false, jobs: [{ runId: run.id }] };
    const show = async (changes: object) => {
      fetcher.mockResolvedValueOnce(ok({ ...run, steps: [step], executionHost: "computer",
        executionAssignment: assignment, workSessionUsage: session, ...changes }));
      await f.load();
      return visible();
    };
    const visible = () => f.rerender().some(n => n.children.includes("Running on computer 123456abcdef. Keep it on and awake."));
    try {
      expect(await show({})).toBe(true);
      vi.advanceTimersByTime(2500);
      expect(visible()).toBe(false);
      for (const changes of [{ startedAt: "stale" }, { stepId: "other" }, { runId: "other" },
        { sessionId: "other" }, { revision: 2 }, { ttlMs: 0 }, { ttlMs: 15001 }, { computer: "spoof" }]) {
        expect(await show({ executionAssignment: { ...assignment, ...changes } })).toBe(false);
      }
      expect(await show({ steps: [step, step] })).toBe(false);
      expect(await show({ workSessionUsage: { ...session, closed: true } })).toBe(false);
      expect(await show({ executionAssignment: undefined, reviewOnly: true })).toBe(false);
      expect(await show({})).toBe(true);
      f.navigation.blur();
      expect(visible()).toBe(false);
    } finally { f.unmount(); vi.useRealTimers(); }
  });
});

describe("host line lease (KOD-02 b2)", () => {
  it("claims the computer only for the assignment's own ttlMs, without RUN_LOCATION", async () => {
    vi.useFakeTimers();
    // The screen's clock stands still, so no real time is taken from the lease and only the expiry timer can end it.
    const start = Date.now();
    const f = fixture("run", { clock: class extends Date { static now() { return start; } } as DateConstructor });
    const sessionId = "ae51ca13-f9cb-4230-b31c-2f52db9a8035";
    const step = { id: "s", name: "Step", stepIndex: 0, status: "RUNNING", startedAt: new Date().toISOString() };
    const assignment = { sessionId, revision: 3, runId: run.id, stepId: step.id, startedAt: step.startedAt, computer: "123456abcdef", ttlMs: 2500 };
    const session = { operation: "replace", version: "work-session-usage.v1", sessionId, revision: 3, closed: false, jobs: [{ runId: run.id }] };
    const line = () => f.rerender().find(n => n.type === "RunHostLine");
    try {
      fetcher.mockResolvedValueOnce(ok({ ...run, steps: [step], executionHost: "computer", executionAssignment: assignment, workSessionUsage: session }));
      await f.load();
      expect(line()?.props.computerLive).toBe(true);
      vi.advanceTimersByTime(2499);
      expect(line()?.props.computerLive).toBe(true);
      vi.advanceTimersByTime(1);
      // The 60 s status lease still shows the line, but it no longer says "computer".
      expect(line()).toBeDefined();
      expect(line()?.props.computerLive).toBe(false);
    } finally { f.unmount(); vi.useRealTimers(); }
  });
});

describe("a run started for one computer (KOD-02)", () => {
  const targetComputerId = "11111111-2222-4333-8444-aaaaaaaaaaaa";
  afterEach(() => vi.unstubAllEnvs());
  it.each([["1", targetComputerId, true], ["1", undefined, false], ["", targetComputerId, false]])("switch %j, target %s: line %s", async (flag, target, shown) => {
    vi.stubEnv("EXPO_PUBLIC_COMPUTER_TARGET", flag);
    const f = fixture("run");
    try {
      fetcher.mockResolvedValueOnce(ok({ ...run, targetComputerId: target }));
      await f.load();
      const line = f.rerender().find(n => n.type === "CodeTaskMachineLine");
      expect(line?.props).toEqual(shown ? expect.objectContaining({ targetId: targetComputerId, runId: run.id, live: false }) : undefined);
    } finally { f.unmount(); }
  });
});

it("reads settled run details through polling and ignores late account responses", async () => {
  const f = fixture("run");
  const models = [{ model: "m", microUsd: "17" }];
  const agent = { agentId: "a", calls: 1, microUsd: "17", models };
  const settled = { version: "job-agent-cost.v1", runId: run.id, status: "matched",
    totalMicroUsd: "17", calls: 1, agents: [agent], models };
  const usage = { version: "run-receipts.v1", operation: "replace", runId: run.id, session: null,
    status: "partial", pending: 1, cancelled: 0, revision: 3, settled };
  const poll = async (receiptUsage: unknown) => {
    fetcher.mockResolvedValueOnce(ok({ ...run, costUsd: 90, receiptUsage }));
    await f.load();
    return f.rerender().filter(n => n.props.selectable && String(n.children).includes("USD"));
  };
  for (const data of [usage, { ...usage, settled: { ...settled, tokens: null } }]) {
    expect((await poll(data)).map(n => n.children)).toEqual([["USD\u00a00.000017\n• a  USD\u00a00.000017\n    ↳ m  USD\u00a00.000017"]]);
  }
  for (const bad of [undefined, { ...usage, revision: 2, pending: 0 },
    { ...usage, settled: { ...settled, agents: [agent, agent] } }]) expect(await poll(bad)).toEqual([]);
  const late = poll(usage);
  f.session.generation++;
  expect(await late).toEqual([]);
});
