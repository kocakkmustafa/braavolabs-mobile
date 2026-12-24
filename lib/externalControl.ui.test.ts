import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MOB-14: a person's own control and the run history. Real screens, store, api client and translations; the network,
// Face ID and the native modules are synthetic. Not a device test.
const ui = vi.hoisted(() => ({ face: true as boolean | Promise<boolean>, said: [] as string[], id: "cn-1", pushed: [] as any[] }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "RefreshControl", "Modal", "ActivityIndicator", "Switch", "Image", "KeyboardAvoidingView"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) }, Alert: { alert: () => {} }, NativeModules: {},
  BackHandler: { addEventListener: () => ({ remove: () => {} }) }, StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1, absoluteFill: {} },
  AccessibilityInfo: { announceForAccessibility: (line: string) => { ui.said.push(line); } },
  Animated: { Value: class { setValue() {} interpolate() { return 0; } }, timing: () => ({ start: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const router = { push: (to: unknown) => { ui.pushed.push(to); }, replace: () => {}, back: () => {}, canGoBack: () => true };
  return { useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }), useRouter: () => router, usePathname: () => "/",
    useLocalSearchParams: () => ({ id: ui.id }), Redirect: "Redirect", useIsFocused: () => true, useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
// The Face ID prompt itself is loaded at the call and has no stand-in here.
vi.mock("./useTabApprovalDecision", async original => ({ ...await original<typeof import("./useTabApprovalDecision")>(), verifyOwner: async () => await ui.face }));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("expo-notifications", () => ({ setNotificationHandler: () => {} }));
vi.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: async () => "", randomUUID: () => "" }));
vi.mock("expo-device", () => ({ isDevice: false }));
vi.mock("expo-constants", () => ({ default: {} }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import AutomationScreen from "../app/settings/automation/[id]";
import AutomationsScreen from "../app/settings/automations";
import { controlResult, flowActions, parseControls, parseFlows, parseHistory } from "./externalControl";
import { CONTROL_COPY_FOR_TESTS, CONTROL_COPY_KEYS, controlCopy as w } from "./externalControlCopy";
import { externalCopy as c } from "./externalAutomationCopy";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen, type Drawn } from "./screenMount";
import { useAppStore } from "./store";

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const ALL = { PAUSE: "review", RESUME: "review", RETRY: "review", STOP: "review" };
const conn = (o: object = {}) => ({ id: "cn-1", label: "Shop", platform: "N8N", enabled: true, status: "ACTIVE", lastPolledAt: "2026-01-02T10:00:00Z", baseUrl: "https://example.invalid", controls: ALL, ...o });
const run = (id: string, o: object = {}) => ({ id, externalId: "ex-" + id, workflowId: "f1", workflowName: "Run " + id, status: "COMPLETED", startedAt: "2026-01-02T09:00:00Z", finishedAt: null, raw: { private: "raw text" }, actions: [], ...o });
const REVIEW_ID = "xcr_00000000-0000-4000-8000-000000000000";

let connections: any, flows: any, runs: any, posts: { path: string; body: any }[], paths: string[];
let review: (body: any) => any, control: (body: any) => any;
let screen: ReturnType<typeof mountScreen>;
const text = (n: Drawn | string): string => (typeof n === "string" ? n : n.children.map(text).join("|"));
const page = () => screen.all().filter(n => n.type === "Text").map(text);
const sees = (line: string) => page().some(x => x.includes(line));
const buttons = () => screen.all().filter(n => n.type === "Pressable").map(text);
async function open(Screen: () => React.ReactNode = AutomationScreen) { screen = mountScreen(() => createElement(Screen as any)); await screen.settle(); }
async function tap(line: string) { screen.press(line); await screen.settle(); }
const reviewed = (platform = "N8N") => (body: any) => reply({
  reviewId: REVIEW_ID, type: body.type, targetId: body.targetId, expiresAt: "2026-01-02T10:05:00Z", platform, label: "Shop",
  execution: ["RETRY", "STOP"].includes(body.type) ? { workflowName: "Named by the server", status: "FAILED", startedAt: null } : null, reasonRequired: body.type === "STOP",
}, 201);

let session = 0;
beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  vi.stubEnv("EXPO_PUBLIC_EXTERNAL_AUTOMATION", "1");
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-" + ++session, "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  useAppStore.setState({ offlineMode: false } as any);
  ui.face = true; ui.said = []; ui.pushed = []; ui.id = "cn-1"; posts = []; paths = [];
  connections = [conn()];
  flows = [{ id: "f1", name: "Orders", active: true }, { id: "f2", name: "Letters", active: false }];
  runs = [run("1", { status: "FAILED", actions: ["RETRY"] }), run("2", { status: "RUNNING", actions: ["STOP"] }), run("3", { workflowName: null, startedAt: null })];
  review = reviewed();
  control = () => reply({ ok: true, detail: "Text of the server" });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    paths.push(path);
    if (init.method === "POST") {
      const body = JSON.parse(init.body);
      posts.push({ path, body });
      return path.endsWith("/control/review") ? review(body) : control(body);
    }
    if (path === "/external-connections") return reply(connections);
    if (path.endsWith("/workflows")) return flows === "down" ? reply({ error: "Discover failed" }, 502) : reply(flows);
    if (path.endsWith("/runs")) return reply(runs);
    return reply({ error: "not part of this test" }, 500);
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("page", () => {
  it("opens from the list; shows flows and history, and only the buttons the server offers", async () => {
    await open(AutomationsScreen);
    screen.all().find(n => n.type === "Pressable" && text(n).includes("Shop"))!.props.onPress();
    expect(ui.pushed).toEqual([{ pathname: "/settings/automation/[id]", params: { id: "cn-1" } }]);
    screen.unmount();
    await open();
    for (const line of ["Orders", "Letters", "Shop", "Run 1", w("activeTag"), w("pausedTag"), w("noStart"), t("status.failed"), t("status.running")]) expect(sees(line)).toBe(true);
    expect(buttons()).toEqual([w("pause"), w("resume"), w("retry"), w("stop")]);
    expect(sees("raw text")).toBe(false);
    expect(sees("example.invalid")).toBe(false);
    expect(posts).toEqual([]);
  });
  it("an older server, a member and a connection that is off: looks only", async () => {
    for (const row of [conn({ controls: undefined }), conn({ controls: {} }), conn({ enabled: false, controls: {} })]) {
      connections = [row];
      await open();
      expect(sees("Run 1")).toBe(true);
      expect(buttons()).toEqual([]);
      screen.unmount();
    }
  });
  it("each part fails alone and can be read again", async () => {
    flows = "down";
    await open();
    expect(page().filter(x => x === w("readFailed"))).toHaveLength(1);
    expect(sees(w("noAutomations"))).toBe(false);
    expect(sees("Run 1")).toBe(true);
    flows = [{ id: "f1", name: "Orders" }];
    await tap(c("check"));
    expect(sees("Orders")).toBe(true);
    // Not said whether it runs: both ways.
    expect(buttons().slice(0, 2)).toEqual([w("pause"), w("resume")]);
  });
  it("names an execution by its automation, else by its number, and says when the last read failed", async () => {
    connections = [conn({ status: "ERROR", lastError: "private" })];
    runs = [run("1", { workflowName: null }), run("2", { workflowName: null, workflowId: "gone", startedAt: "2020-01-02T09:00:00Z" })];
    await open();
    expect(page().filter(x => x.includes("Orders"))).toHaveLength(2);
    expect(sees("ex-2")).toBe(true);
    expect(sees("2020")).toBe(true);
    expect(sees(c("pollError"))).toBe(true);
    expect(sees(w("lastRead").split("{")[0]!)).toBe(false);
    expect(sees("private")).toBe(false);
  });
  it("another connection's id offers nothing, and switch OFF leaves", async () => {
    ui.id = "cn-9";
    await open();
    expect(sees(w("readFailed"))).toBe(true);
    expect(buttons()).toEqual([c("check")]);
    screen.unmount();
    paths = [];
    vi.stubEnv("EXPO_PUBLIC_EXTERNAL_AUTOMATION", "0");
    await open();
    expect(screen.all().map(n => n.type)).toEqual(["Redirect"]);
    expect(paths).toEqual([]);
  });
});

describe("control", () => {
  it("pause: reviewed, asked, confirmed, sent once", async () => {
    await open();
    await tap(w("pause"));
    expect(posts).toEqual([{ path: "/external-connections/cn-1/control/review", body: { type: "PAUSE", targetId: "f1" } }]);
    // Alone on the page.
    expect(sees(w("askPause"))).toBe(true);
    expect(sees("Orders")).toBe(true);
    expect(sees("Letters")).toBe(false);
    await tap(w("pause"));
    expect(posts.slice(1)).toEqual([{ path: "/external-connections/cn-1/control", body: { type: "PAUSE", targetId: "f1", reviewId: REVIEW_ID } }]);
    expect(page()).toContain(w("acceptedNow"));
    expect(sees("Text of the server")).toBe(false);
    expect(ui.said).toContain(w("askPause"));
    expect(ui.said.at(-1)).toBe(w("acceptedNow"));
    await tap(w("close"));
    expect(sees("Letters")).toBe(true);
    expect(posts).toHaveLength(2);
  });
  it("cancel sends nothing", async () => {
    await open();
    await tap(w("retry"));
    expect(sees("Named by the server")).toBe(true);
    expect(sees(w("effectRetry"))).toBe(true);
    await tap(w("cancel"));
    expect(posts).toHaveLength(1);
    expect(sees("Letters")).toBe(true);
  });
  it("stop needs a reason", async () => {
    await open();
    await tap(w("stop"));
    await tap(w("stop"));
    expect(posts).toHaveLength(1);
    expect(sees(c("reasonNeeded"))).toBe(true);
    expect(ui.said.at(-1)).toBe(c("reasonNeeded"));
    screen.all().find(n => n.type === "TextInput")!.props.onChangeText("  Wrong list ");
    await screen.settle();
    await tap(w("stop"));
    expect(posts[1]!.body).toEqual({ type: "STOP", targetId: "ex-2", reviewId: REVIEW_ID, reason: "Wrong list" });
  });
  it("no Face ID, nothing sent, and it can be tried again", async () => {
    ui.face = false;
    await open();
    await tap(w("pause"));
    await tap(w("pause"));
    expect(posts).toHaveLength(1);
    expect(sees(w("unverified"))).toBe(true);
    expect(ui.said.at(-1)).toBe(w("unverified"));
    ui.face = true;
    await tap(w("pause"));
    expect(posts).toHaveLength(2);
  });
  it("Make: the extra line, and a direct action is still asked first", async () => {
    connections = [conn({ platform: "MAKE", controls: { TRIGGER: "direct", PAUSE: "review" } })];
    review = reviewed("MAKE");
    await open();
    await tap(w("trigger"));
    expect(posts).toEqual([]);
    expect(sees(w("effectTrigger"))).toBe(true);
    await tap(w("trigger"));
    expect(posts).toEqual([{ path: "/external-connections/cn-1/control", body: { type: "TRIGGER", targetId: "f1" } }]);
    await tap(w("close"));
    await tap(w("pause"));
    expect(sees(w("makePause"))).toBe(true);
  });
  it("a direct question keeps its connection and its warning when the connection cannot be read any more", async () => {
    connections = [conn({ platform: "MAKE", controls: { PAUSE: "direct" } })];
    await open();
    await tap(w("pause"));
    connections = "down";
    screen.all().find(n => n.type === "ScrollView")!.props.refreshControl.props.onRefresh();
    await screen.settle();
    for (const line of ["MAKE", "Shop", w("makePause")]) expect(sees(line)).toBe(true);
  });
  it("left or withdrawn while Face ID asks: nothing is sent and the question does not come back", async () => {
    for (const [leaves, face] of [[true, true], [true, false], [false, true]] as const) {
      let answer!: (value: boolean) => void;
      ui.face = new Promise<boolean>(done => { answer = done; });
      posts = [];
      await open();
      await tap(w("pause"));
      await tap(w("pause"));
      expect(sees(c("sending"))).toBe(false);
      if (leaves) { screen.unmount(); await open(); } else await tap(w("cancel"));
      answer(face);
      await screen.settle();
      expect(posts).toHaveLength(1);
      expect(sees("Letters")).toBe(true);
      screen.unmount();
    }
  });
  it("a page opened again while the request is on its way reads the new state when the answer comes", async () => {
    let answer!: (value: unknown) => void;
    control = () => new Promise(done => { answer = done; });
    await open();
    await tap(w("pause"));
    await tap(w("pause"));
    screen.unmount();
    await open();
    flows = [{ id: "f1", name: "Orders", active: false }];
    answer(reply({ ok: true }));
    await screen.settle();
    await tap(w("close"));
    expect(buttons()[0]).toBe(w("resume"));
  });
  it("a review of something else is no review", async () => {
    review = body => reviewed()({ ...body, targetId: "f2" });
    await open();
    await tap(w("pause"));
    expect(sees(w("notSent"))).toBe(true);
    expect(buttons()).toEqual([w("close")]);
  });
  it("no answer: unclear, not sent again, and still there after leaving", async () => {
    control = () => { throw new TypeError("Network request failed"); };
    await open();
    await tap(w("pause"));
    await tap(w("pause"));
    expect(sees(w("controlUnknown"))).toBe(true);
    screen.unmount();
    await open();
    expect(sees(w("controlUnknown"))).toBe(true);
    expect(buttons()).toEqual([w("close")]);
    expect(posts).toHaveLength(2);
  });
  it("left while it is on its way: comes back to the same request, not to a new button; a question is withdrawn", async () => {
    let answer!: (value: unknown) => void;
    control = () => new Promise(done => { answer = done; });
    await open();
    await tap(w("pause"));
    screen.unmount();
    await open();
    expect(sees("Letters")).toBe(true);
    await tap(w("pause"));
    await tap(w("pause"));
    screen.unmount();
    await open();
    expect(sees(c("sending"))).toBe(true);
    expect(sees(w("cancel"))).toBe(false);
    answer(reply({ error: "no", code: "CONTROL_REFUSED" }, 502));
    await screen.settle();
    expect(sees(w("controlRefused"))).toBe(true);
    expect(posts).toHaveLength(3);
  });
  it("new AI requests blocked: a pause goes through, a start does not", async () => {
    useAppStore.setState({ offlineMode: true } as any);
    await open();
    await tap(w("resume"));
    expect(posts).toEqual([]);
    expect(sees(t("chat.offlineBlockedNotice"))).toBe(true);
    await tap(w("close"));
    await tap(w("pause"));
    await tap(w("pause"));
    expect(posts).toHaveLength(2);
  });
});

describe("rules", () => {
  it("says that nothing was sent only when that is known", () => {
    const e = (status: number, code?: string, message = "Text") => ({ status, code, message });
    const cases: [unknown, string][] = [
      [e(409, "CONTROL_EXPIRED"), "controlExpired"], [e(409, "CONTROL_ALREADY_SENT"), "controlAlready"], [e(409, "CONTROL_REFUSED"), "controlChanged"], [e(409), "controlChanged"],
      [e(502, "CONTROL_REFUSED"), "controlRefused"], [e(502, "CONTROL_NOT_REACHED"), "controlNotReached"], [e(403, "CONTROL_NOT_REACHED"), "controlNotReached"],
      [e(502, "CONTROL_OUTCOME_UNKNOWN"), "controlUnknown"], [e(502), "controlUnknown"], [e(502, undefined, "API error: 502"), "controlUnknown"], [e(502, "NEW_CODE"), "controlUnknown"],
      [e(500), "controlUnknown"], [e(503), "controlUnknown"], [e(0), "controlUnknown"], [e(408), "controlUnknown"], [new Error("x"), "controlUnknown"], [null, "controlUnknown"],
      [e(400), "notAccepted"], [e(401), "signedOut"], [e(403), "notAccepted"], [e(404), "notAccepted"], [e(429), "notSent"],
    ];
    for (const [error, result] of cases) expect([error, controlResult(error)]).toEqual([error, result]);
    for (const status of [0, 500, 502]) expect(controlResult(e(status), false)).toBe("notSent");
  });
  it("reads odd answers without inventing a permission", () => {
    expect(parseControls({ TRIGGER: "review", PAUSE: true, STOP: "review", DELETE: "direct" })).toEqual({ STOP: "review" });
    expect(parseControls(["PAUSE"])).toEqual({});
    expect(flowActions({ id: "a b", name: "x", active: true }, { PAUSE: "review" })).toEqual([]);
    expect(parseFlows([{ id: "f", name: null }])).toEqual([{ id: "f", name: "f", active: null }]);
    expect(parseHistory([{ id: "r", externalId: "e/1", status: "NEW", startedAt: "never", actions: ["RETRY"] }])).toEqual([
      { id: "r", externalId: "e/1", workflowId: null, workflowName: null, status: null, startedAt: null, actions: [] }]);
    expect(() => parseHistory([{ id: "r" }])).toThrow();
    expect(() => parseFlows({})).toThrow();
  });
  it("every language has every text and names the actions differently", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const copy = CONTROL_COPY_FOR_TESTS[locale];
      expect(Object.keys(copy).sort()).toEqual([...CONTROL_COPY_KEYS].sort());
      expect(Object.values(copy).every(x => x.trim())).toBe(true);
      expect(copy.lastRead).toContain("{date}");
      expect(new Set([copy.pause, copy.resume, copy.retry, copy.stop, copy.trigger]).size).toBe(5);
    }
  });
});
