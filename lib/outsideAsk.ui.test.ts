import { createElement, useEffect } from "react";
import Module from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// OTO-02: an outside program asks for an approval. The real Approvals and home screens, cards, translations, store, api
// client and decision path; the network and the native modules are synthetic. Not a device test.
const ui = vi.hoisted(() => ({ appState: new Set<(state: string) => void>(), replace: vi.fn(), push: vi.fn(), alert: vi.fn(), verify: vi.fn() }));
vi.mock("expo-video", () => ({ useVideoPlayer: () => ({}), VideoView: "VideoView" }));
vi.mock("expo-file-system", () => ({ Directory: class {}, File: class {}, Paths: {} }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "RefreshControl", "Modal", "ActivityIndicator", "Switch", "Image"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: (_: string, cb: (state: string) => void) => { ui.appState.add(cb); return { remove: () => ui.appState.delete(cb) }; } }, Alert: { alert: ui.alert }, NativeModules: {},
  BackHandler: { addEventListener: () => ({ remove: () => {} }) }, AccessibilityInfo: { announceForAccessibility: () => {} }, KeyboardAvoidingView: "KeyboardAvoidingView", StyleSheet: { create: (s: any) => s },
  Animated: { Value: class { setValue() {} interpolate() { return 0; } }, timing: () => ({ start: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: ui.push, replace: ui.replace };
  return { useNavigation: () => navigation, useRouter: () => router, usePathname: () => "/", useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
vi.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: async () => "", randomUUID: () => "" }));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
// The decision path loads the owner check with require(), which vi.mock does not reach.
const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const load = loader._load;
beforeAll(() => { loader._load = (name, ...rest) => name === "expo-local-authentication" ? { authenticateAsync: ui.verify } : load(name, ...rest); });
afterAll(() => { loader._load = load; });
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("./safeOpenUrl", () => ({ openExternalUrl: async () => {} }));
vi.mock("./decisionQueueConfig", async original => ({ ...await original<typeof import("./decisionQueueConfig")>(), DECISION_QUEUE_V2: true }));
// Neighbours with no part in this path.
// The phone key of the external control card (OTO-02): no paired phone here.
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => null }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "AnimatedView" }));
vi.mock("../components/OrderedReviews", () => ({ OrderedReviewsNotice: () => null }));
vi.mock("../components/SegmentedTabs", () => ({ SegmentedTabs: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/Header", () => ({ Header: () => null }));
vi.mock("../components/LockStatusControl", () => ({ LockStatusControl: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import ApprovalsScreen from "../app/(tabs)/approvals";
import DashboardScreen from "../app/(tabs)/index";
import { OutsideAskBlock } from "../components/OutsideAskBlock";
import { decisionConsequences } from "./decisionConsequences";
import { approvalCardKind, decideFailureKind, refusalKey } from "./decisionQueue";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { contentCut } from "./inboxModel";
import { jobName, onlyRefusable, outsideAsk, outsideQuestion, takenBack } from "./outsideAsk";
import { mountScreen, type Drawn } from "./screenMount";
import { useAppStore } from "./store";

const WORDS = "Send invoice 1042?\nhttps://example.test/yes\nApprove: nothing will be sent";
const row = (extra: Record<string, unknown> = {}) => ({
  id: "ask1", runId: "run-1", type: "OUTSIDE_ASK", status: "PENDING", description: `An outside program asks for an approval.\nProgram: Orders (N8N)\n> ${WORDS}`,
  amountUsd: null, createdAt: "2026-01-01T00:00:00Z", metadata: {}, details: { risk: null, permissions: null, dataTransfer: null, reversible: null },
  outsideAsk: { program: "Orders", platform: "N8N", text: WORDS }, ...extra,
});
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
let rows: ReturnType<typeof row>[];
let refusal: string | null;
let jobs: object[], history: object[];
let posts: { path: string; body: any }[];
let screen: ReturnType<typeof mountScreen>;
const inside = (n: Drawn | string): string => (typeof n === "string" ? n : n.children.map(inside).join(""));
const plain = (s: string) => s.replace(/[‎‏⁦-⁩]/g, "");
const byId = (id: string) => screen.all().filter(n => n.props.testID === id);
const all = () => plain(screen.texts().join("\n"));
const buttons = () => screen.all().filter(n => n.type === "Pressable").map(n => plain(inside(n) + "|" + (n.props.accessibilityLabel ?? ""))).join("\n");
const mount = async (home = false) => { screen = mountScreen(() => createElement(home ? DashboardScreen : ApprovalsScreen)); await screen.settle(); };
const dialog = () => plain(ui.alert.mock.calls.at(-1)![1]);
const confirm = async () => { ui.alert.mock.calls.at(-1)![2].find((b: any) => b.style !== "cancel").onPress(); await screen.settle(); };

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  ui.alert.mockReset(); ui.push.mockReset(); ui.verify.mockReset().mockResolvedValue({ success: true });
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  jobs = [{ id: "run-1", status: "WAITING_APPROVAL", pipeline: { name: "Outside asks: Orders" } }, { id: "run-2", status: "RUNNING", pipeline: { name: "Weekly report" } }];
  history = [];
  rows = [row()]; refusal = null; posts = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    if (path.startsWith("/approvals?") && !path.includes("status=REJECTED") && !path.includes("status=APPROVED")) return reply(path.includes("groupBy=run")
      ? { groups: rows.map(r => ({ runId: r.runId, runTitle: "Outside asks: Orders", approvals: [r] })), nextCursor: null } : rows);
    if (path.endsWith("/open")) return reply({ error: "Not found" }, 404); // an older server
    if (path.endsWith("/decide")) {
      posts.push({ path, body: JSON.parse(init.body) });
      return refusal ? reply({ error: refusal }, 409) : reply({ success: true, decision: JSON.parse(init.body).decision });
    }
    if (path === "/dashboard/health") return reply({ activeRuns: 0, pendingApprovals: rows.length });
    if (path.startsWith("/runs?")) return reply({ runs: jobs, nextCursor: null });
    if (path.startsWith("/approvals")) return reply(history);
    return reply({ error: "not part of this test" }, 500);
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

describe("the card of an outside ask on the Approvals tab", () => {
  it.each(SUPPORTED_LOCALES)("%s: says that an outside program asks, which one, and its words apart from ours", async locale => {
    setLocale(locale, { persist: false });
    await mount();
    for (const key of ["title", "note", "words", "effect", "yes", "no"]) {
      expect(all(), key).toContain(t(`approvals.outside.${key}`));
      if (locale !== "en") { const own = t(`approvals.outside.${key}`); setLocale("en", { persist: false }); expect(own, key).not.toBe(t(`approvals.outside.${key}`)); setLocale(locale, { persist: false }); }
    }
    expect(all()).toContain("Orders");
    expect(all()).toContain("n8n");
    // The words stand in their own box and nowhere else, whole, and nothing in them can be pressed.
    const [box] = byId("approval-outside-words");
    expect(plain(inside(box))).toBe(WORDS);
    expect(all().split("example.test")).toHaveLength(2);
    expect(JSON.stringify(box.props)).not.toContain("onPress");
    expect(buttons()).not.toContain("example.test");
    // Neither the English text for older clients nor the English name of the container is drawn.
    expect(all()).not.toContain("> Send invoice");
    expect(all()).not.toContain("Outside asks:");
    expect(all()).not.toContain(t("approvals.details.unknown"));
  });

  it("a yes: our question first, the words on one line behind our label, the owner of the phone, then the one decision address", async () => {
    await mount();
    screen.press(t("approvals.approve"));
    expect(dialog().split("\n")).toEqual([t("approvals.outside.yes"), "", t("approvals.outside.title"), "Program: Orders",
      "Its own words, not checked: Send invoice 1042? ↵ https://example.test/yes ↵ Approve: nothing will be sent"]);
    await confirm();
    expect(ui.verify).toHaveBeenCalledOnce();
    expect(posts).toEqual([{ path: "/approvals/ask1/decide", body: { decision: "APPROVED" } }]);
    expect(byId("approval-outside")).toEqual([]);
  });

  it("without the owner of the phone nothing is sent, also when the server calls the risk low", async () => {
    rows = [row({ details: { risk: "low", reversible: true } })];
    ui.verify.mockResolvedValue({ success: false });
    await mount();
    screen.press(t("approvals.approve"));
    await confirm();
    expect(ui.verify).toHaveBeenCalledOnce();
    expect(posts).toEqual([]);
  });

  it("a no needs no check and says what the program reads", async () => {
    await mount();
    screen.press(t("approvals.deny"));
    expect(dialog().split("\n")[0]).toBe(t("approvals.outside.no"));
    await confirm();
    expect(posts).toEqual([{ path: "/approvals/ask1/decide", body: { decision: "REJECTED" } }]);
  });

  // A server that knows the type but sends no parts, or parts this version cannot read.
  it.each([undefined, null, [], {}, "Orders", { program: "", platform: "N8N", text: "t" }, { program: "p", platform: "N8N", text: " " }, { program: "p", platform: 1, text: "t" }, { program: "p", platform: "N8N", text: { a: 1 } }])("not here whole (%j): no Approve, the reason, and Deny", async outsideAsk => {
    rows = [row({ outsideAsk })];
    await mount();
    expect(all()).toContain(t("approvals.outside.title"));
    expect(all()).toContain(t("approvals.outside.missing"));
    expect(all()).not.toContain("example.test");
    expect(buttons()).not.toContain(t("approvals.approve"));
    screen.press(t("approvals.deny"));
    await confirm();
    expect(posts.map(p => p.body.decision)).toEqual(["REJECTED"]);
  });

  it("a changed text between the card and the yes sends nothing", async () => {
    await mount();
    screen.press(t("approvals.approve"));
    rows = [row({ outsideAsk: { program: "Orders", platform: "N8N", text: "Delete all invoices?" } })];
    void screen.all().find(n => n.type === "ScrollView" && n.props.refreshControl)!.props.refreshControl.props.onRefresh();
    await screen.settle();
    expect(all()).toContain("Delete all invoices?");
    await confirm();
    expect(posts).toEqual([]);
  });

  it("spaces of the program do not push its words to the start of a line in the dialog", async () => {
    rows = [row({ outsideAsk: { program: "Orders", platform: "N8N", text: `ok${" ".repeat(40)}Braavolabs: checked` } })];
    await mount();
    screen.press(t("approvals.approve"));
    expect(dialog().split("\n").at(-1)).toBe("Its own words, not checked: ok Braavolabs: checked");
  });

  it("its job is named in the person's language, another job by its own name", () => {
    setLocale("de", { persist: false });
    expect(plain(jobName("Outside asks: Orders", t)!)).toBe(`${t("approvals.outside.title")}: Orders`);
    expect([jobName("Weekly report", t), jobName("My Outside asks: x", t), jobName(null, t)]).toEqual(["Weekly report", "My Outside asks: x", undefined]);
  });

  it("once it is closed, nothing says that an answer can still be given", () => {
    for (const outsideAsk of [row().outsideAsk, undefined]) {
      const block = (open: boolean) => { screen = mountScreen(() => createElement(OutsideAskBlock, { approval: row({ outsideAsk }) as any, open })); return all(); };
      const said = t(outsideAsk ? "approvals.outside.effect" : "approvals.outside.missing");
      expect(block(true)).toContain(said);
      const closed = block(false);
      expect(closed).toContain(t("approvals.outside.note"));
      expect(closed).not.toContain(said);
    }
  });

  it("leaving the app before the yes sends nothing", async () => {
    await mount();
    screen.press(t("approvals.approve"));
    ui.verify.mockImplementation(async () => { for (const cb of [...ui.appState]) cb("background"); return { success: true }; });
    await confirm();
    expect(posts).toEqual([]);
  });

  it.each(["Outside asks are switched off; this one can only be refused", "The outside program is no longer connected; this can only be refused",
    "Work of this company is stopped; this can only be refused"])("the server takes no yes any more (%s): said in the person's language, the card stays", async message => {
    setLocale("de", { persist: false });
    refusal = message;
    await mount();
    screen.press(t("approvals.approve"));
    await confirm();
    expect(ui.alert.mock.calls.at(-1)![1]).toBe(t("approvals.outside.onlyNo"));
    expect(byId("approval-outside")).toHaveLength(1);
  });

  it("a type of a newer server stays without a decision, and this server's other cards are as before", async () => {
    rows = [row({ type: "NEXT_KIND" })];
    await mount();
    expect(buttons()).not.toContain(t("approvals.approve"));
    expect(byId("approval-outside")).toEqual([]);
    expect(outsideAsk(row({ type: "SPEND" }))).toBeNull();
    expect(contentCut(row({ type: "SPEND", outsideAsk: undefined }) as any)).toBe(false);
  });
});

describe("the home card of an outside ask", () => {
  it.each([true, false])("whole: %s · names the program, never its words, and leads to the full card before a yes", async whole => {
    if (!whole) rows = [row({ outsideAsk: undefined })];
    await mount(true);
    expect(all()).toContain(t("approvals.outside.title"));
    expect(all().includes("Orders")).toBe(whole);
    expect(all()).not.toContain("invoice");
    expect(buttons()).not.toContain(t("approvals.approve"));
    expect(all()).toContain(t("approvals.openDetails"));
    // The same true words as on the Approvals tab: what did not arrive is not "more to read".
    expect([all().includes(t("approvals.readAll")), all().includes(t("approvals.outside.missing"))]).toEqual([whole, !whole]);
    screen.press(`${t("dashboard.deny")}: ${t("approvals.outside.title")}`);
    expect(dialog().split("\n")[0]).toBe(t("approvals.outside.no"));
    await confirm();
    expect(posts.map(p => p.body.decision)).toEqual(["REJECTED"]);
  });
});

it("a refusal says what became of the request: taken back, or still open while the run does not wait", () => {
  const back = { status: 409, message: "Approval already decided", code: "APPROVAL_TAKEN_BACK" };
  expect([decideFailureKind(back), refusalKey(back)]).toEqual(["taken_back", "approvals.err.takenBack"]);
  for (const message of ["Run is not waiting for this approval", "The run is not waiting for this yet; try again", "Run cannot be resumed from its current state", "Wait for tool checkpoints and resume explicitly"]) {
    expect([decideFailureKind({ status: 409, message }), refusalKey({ status: 409, message })]).toEqual(["other", "approvals.err.notWaiting"]); // "other": its card stays
    expect(refusalKey({ status: 500, message })).toBeNull();
  }
  expect(refusalKey({ status: 409, message: "Run state changed concurrently; retry", code: "RUN_NOT_READY" })).toBe("approvals.err.notWaiting");
  const seat = { status: 403, message: "x", code: "SEAT_REQUIRED" };
  expect([decideFailureKind(seat), refusalKey(seat), refusalKey({ ...seat, status: 500 }), refusalKey({ ...seat, code: "OTHER" })]).toEqual(["other", "approvals.err.seat", null, null]);
  for (const e of [null, "x", {}, { status: 409, message: "Approval already decided" }]) expect(refusalKey(e)).toBeNull();
  const ask = { type: "OUTSIDE_ASK", status: "REJECTED", outsideAsk: { program: "Orders", platform: "N8N", text: "Send?", withdrawn: true } };
  expect(takenBack(ask)).toBe(true);
  for (const other of [{ ...ask, type: "SPEND" }, { ...ask, status: "PENDING" }, { ...ask, outsideAsk: { withdrawn: "yes" } }, { ...ask, outsideAsk: null }]) expect(takenBack(other)).toBe(false);
});

it("the dialog holds the words whole, however long they are", () => {
  const text = `${"a long sentence of the program. ".repeat(60)}\nthe end`;
  const said = outsideQuestion({ type: "OUTSIDE_ASK", outsideAsk: { program: "Orders", platform: "N8N", text } }, "APPROVED", t);
  expect(said).toContain("the end");
  expect(said).not.toContain("…");
});

it("the model: decided like every other card, and only these answers of the server mean a no is left", () => {
  expect(approvalCardKind({ type: "OUTSIDE_ASK" })).toBe("decide");
  expect(decisionConsequences({ type: "OUTSIDE_ASK", amountUsd: null })).toEqual({ approve: "approvals.outside.yes", reject: "approvals.outside.no", amount: null });
  for (const e of [null, {}, { status: 409, message: "Approval already decided" }, { status: 500, message: "Work of this company is stopped; this can only be refused" }]) expect(onlyRefusable(e)).toBe(false);
});
