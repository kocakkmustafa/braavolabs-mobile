import { randomUUID } from "node:crypto";
import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MOB-11: the real home screen with the real lock status control and LOCK_STATUS on: opt in, leave the app, a push
// while the phone is locked. The network and the native lock screen module are synthetic. Not a device test.
const ui = vi.hoisted(() => ({
  phase: "active", watchers: new Set<(state: string) => void>(), wake: null as null | (() => void), started: false, shown: [] as unknown[], cleared: 0, on: true,
}));
const bridge = vi.hoisted(() => ({
  publishChecked: (active: number, pending: number, _a: string, _p: string, _start: boolean, done: (ok: boolean) => void) => { ui.started = true; ui.shown.push({ active, pending }); done(true); },
  clear: () => { if (ui.started) ui.cleared++; ui.started = false; ui.wake = null; },
  // The rule of LockBridge.swift, not its code: a refresh needs the background and a shown activity (fresh or stale).
  beginRefreshV1: (done: (ticket: string | null) => void) => done(ui.phase !== "background" ? null : ui.started ? "ticket" : ""),
  refreshV1: (_ticket: string, active: number, pending: number, done: (ok: boolean) => void) => { ui.shown.push({ active, pending }); done(true); },
  cancelRefreshV1: () => {},
  waitForWakeV1: (run: () => void) => { ui.wake = run; },
}));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "KeyboardAvoidingView", "ScrollView", "RefreshControl", "Modal", "ActivityIndicator", "Switch", "Image"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { get currentState() { return ui.phase; }, addEventListener: (_: string, cb: (state: string) => void) => { ui.watchers.add(cb); return { remove: () => ui.watchers.delete(cb) }; } },
  Alert: { alert: () => {} }, NativeModules: { BraavoStatus: bridge }, AccessibilityInfo: {},
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: () => {}, replace: () => {} };
  return { useNavigation: () => navigation, useRouter: () => router, useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("./safeOpenUrl", () => ({ openExternalUrl: async () => {} }));
vi.mock("./lockStatus", async original => ({ ...await original<typeof import("./lockStatus")>(), get LOCK_STATUS() { return ui.on; } }));
// The phone key of the external control card (OTO-02): no paired phone here.
vi.mock("expo-crypto", () => ({}));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => null }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "AnimatedView" }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/Header", () => ({ Header: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import DashboardScreen from "../app/(tabs)/index";
import { setLocale } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const reply = (body: unknown, status = 200, headers = {}) => ({ ok: status < 300, status, headers: new Headers(headers), json: async () => body, text: async () => JSON.stringify(body) });
let waiting: string[], cut: boolean, down: false | number, reads: number, hold: null | Promise<void>;
/** Paths whose connection breaks once `hold` is over. */
let broken: string[];
/** Answers in the place of the usual ones. */
let instead: Record<string, () => unknown>;
let screen: ReturnType<typeof mountScreen>;
const toggle = () => screen.all().find(n => n.type === "Switch");
async function go(phase: string) { ui.phase = phase; [...ui.watchers].forEach(cb => cb(phase)); await screen.settle(); }
async function push() { const run = ui.wake; ui.wake = null; run?.(); await screen.settle(); }
async function optIn(Screen = DashboardScreen) {
  screen = mountScreen(() => createElement(Screen));
  await screen.settle();
  // A read that began before the choice does not count.
  await new Promise(done => setTimeout(done, 5));
  toggle()!.props.onValueChange(true);
  await screen.settle();
}

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  Object.assign(ui, { phase: "active", wake: null, started: false, shown: [], cleared: 0, on: true });
  ui.watchers.clear();
  waiting = ["a"]; cut = down = false; reads = 0; hold = null; broken = []; instead = {};
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    if (down) { const status = down; await hold; return reply({ error: "down" }, status); }
    if (broken.some(start => path.startsWith(start))) { await hold; throw new TypeError("Network request failed"); }
    const other = Object.keys(instead).find(start => path.startsWith(start));
    if (other) { await hold; return instead[other](); }
    if (path.startsWith("/approvals")) {
      reads++;
      const rows = waiting;
      await hold;
      return reply(rows.map(id => ({ id, runId: `run-${id}`, type: "SPEND", status: "PENDING", description: id, amountUsd: null, createdAt: "2026-01-01T00:00:00Z", metadata: {}, details: { risk: "low", reversible: true } })),
        200, cut ? { "X-Result-Truncated": "true" } : {});
    }
    if (path === "/dashboard/health") return reply({ activeRuns: 1, pendingApprovals: waiting.length });
    if (path.startsWith("/dashboard/runs")) return reply({ runs: [], total: 0 });
    if (path === "/companies") return reply([{ id: "co-1", name: "Synthetic", status: "ACTIVE" }]);
    return reply({ error: "not part of this test" }, 500);
  }));
});
afterEach(() => { screen.unmount(); vi.unstubAllGlobals(); });

describe("lock screen numbers, LOCK_STATUS on", () => {
  it("follow the phone into the background and every push on the locked phone", async () => {
    await optIn();
    expect(ui.shown).toEqual([{ active: 1, pending: 1 }]);
    waiting = ["a", "b"];
    await go("background");
    expect(ui.shown.at(-1)).toEqual({ active: 1, pending: 2 });
    waiting = ["a", "b", "c"];
    await push();
    expect(ui.shown.at(-1)).toEqual({ active: 1, pending: 3 });
    waiting = ["c"];
    await push();
    expect(ui.shown.at(-1)).toEqual({ active: 1, pending: 1 });
    expect(ui.cleared).toBe(0);
    await go("active");
    expect(toggle()!.props.value).toBe(true);
    expect(ui.cleared).toBe(0);
  });

  it("a push after the app came back, or without the opt-in, reads nothing for the lock screen", async () => {
    await optIn();
    await go("background");
    const late = ui.wake!;
    await go("active");
    const shown = ui.shown.length;
    late();
    await screen.settle();
    expect(ui.shown).toHaveLength(shown);
    toggle()!.props.onValueChange(false);
    await screen.settle();
    await go("background");
    expect(ui.wake).toBeNull();
  });

  it.each(["cut", "down"])("numbers that are not known end the display (%s)", async why => {
    await optIn();
    await go("background");
    expect(ui.cleared).toBe(0);
    if (why === "cut") cut = true; else down = 500;
    const shown = ui.shown.length;
    await push();
    expect(ui.shown).toHaveLength(shown);
    expect(ui.cleared).toBe(1);
    expect(ui.wake).toBeNull();
  });

  it("a push during a read is followed by one more read", async () => {
    await optIn();
    await go("background");
    let open!: () => void;
    hold = new Promise(done => { open = done; });
    waiting = ["a", "b"];
    await push();
    waiting = ["a", "b", "c"];
    await push();
    await push();
    const before = reads;
    hold = null;
    open();
    await screen.settle();
    expect(ui.shown.at(-1)).toEqual({ active: 1, pending: 3 });
    expect(reads).toBe(before + 1);
    expect(ui.cleared).toBe(0);
  });

  it("a sign-in that ran out on the locked phone publishes nothing and keeps the choice", async () => {
    await optIn();
    await go("background");
    const shown = ui.shown.length;
    down = 401;
    await push();
    expect(ui.shown).toHaveLength(shown);
    expect(ui.cleared).toBe(0);
    down = false;
    waiting = ["a", "b"];
    await push();
    expect(ui.shown.at(-1)).toEqual({ active: 1, pending: 2 });
  });

  it("signing out on the locked phone ends it", async () => {
    await optIn();
    await go("background");
    useAppStore.getState().setAuth("session-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    await screen.settle();
    expect(ui.cleared).toBeGreaterThan(0);
    expect(ui.wake).toBeNull();
  });

  const reload = () => screen.all().find(n => n.type === "ScrollView" && n.props.refreshControl)!.props.refreshControl.props.onRefresh();
  it("a read that ends while the app is leaving does not end the display", async () => {
    await optIn();
    let open!: () => void;
    hold = new Promise(done => { open = done; });
    reload();
    await screen.settle();
    await go("inactive");
    hold = null;
    open();
    await screen.settle();
    expect([ui.cleared, ui.shown.length]).toEqual([0, 1]);
    waiting = ["a", "b"];
    await go("background");
    expect([ui.cleared, ui.shown.at(-1)]).toEqual([0, { active: 1, pending: 2 }]);
  });

  const ALL = ["/dashboard/health", "/dashboard/runs", "/approvals"];
  /** A read is on its way, the app leaves the front, then the read ends. */
  async function leaveDuringRead(ends: () => void, poll = false) {
    await optIn();
    let open!: () => void;
    hold = new Promise(done => { open = done; });
    ends();
    // The poll of the screen is given up when the app leaves; a reload by hand is not.
    if (poll) { await go("inactive"); await go("active"); await new Promise(done => setTimeout(done, 5)); } else reload();
    await screen.settle();
    await go("inactive");
    open();
    hold = null;
    await screen.settle();
  }

  it.each([["every connection", ALL], ["one connection", ALL.slice(0, 1)], ["the list's connection", ALL.slice(2)]])(
    "%s that breaks while the app is leaving keeps the display, and the next read decides", async (_name, paths) => {
      await leaveDuringRead(() => { broken = paths; });
      expect([ui.cleared, ui.shown.length, toggle()!.props.value]).toEqual([0, 1, true]);
      broken = [];
      waiting = ["a", "b"];
      await go("background");
      expect([ui.cleared, ui.shown.at(-1)]).toEqual([0, { active: 1, pending: 2 }]);
    });

  it("a display kept that way ends when the next read in front fails too", async () => {
    await leaveDuringRead(() => { broken = ALL; });
    expect(ui.cleared).toBe(0);
    await go("active");
    reload();
    await screen.settle();
    expect([ui.cleared, toggle()!.props.value]).toEqual([1, false]);
  });

  it.each([["every connection", ALL], ["one connection", ALL.slice(0, 1)], ["the list's connection", ALL.slice(2)]])(
    "%s that breaks in the background keeps the display without a new number, and the next push reads again", async (_name, paths) => {
      await optIn();
      broken = paths;
      waiting = ["a", "b"];
      await go("background");
      expect([ui.cleared, ui.shown.length, toggle()!.props.value]).toEqual([0, 1, true]);
      broken = [];
      await push();
      expect([ui.cleared, ui.shown.at(-1)]).toEqual([0, { active: 1, pending: 2 }]);
    });

  it.each<[string, string, () => unknown]>([
    ["a cut list", "/approvals", () => reply([], 200, { "X-Result-Truncated": "true" })],
    ["a list that is none", "/approvals", () => reply({})],
    ["no health numbers", "/dashboard/health", () => reply(null)],
    ["runs that are none", "/dashboard/runs", () => reply({})],
    ["a refusal of the runs", "/dashboard/runs", () => reply({ error: "no" }, 403)],
    ["an error of the server", "/dashboard/health", () => reply({ error: "no" }, 500)],
  ])("%s beside broken connections ends the display in the background", async (_name, path, answer) => {
    await optIn();
    instead = { [path]: answer };
    broken = ALL.filter(other => other !== path);
    await go("background");
    expect([ui.cleared, toggle()!.props.value]).toEqual([1, false]);
  });

  it("signing out ends a display that nothing could be read for", async () => {
    await optIn();
    broken = ALL;
    await go("background");
    expect(ui.cleared).toBe(0);
    useAppStore.getState().clearAuth();
    await screen.settle();
    expect(ui.cleared).toBeGreaterThan(0);
    expect(ui.wake).toBeNull();
  });

  it("no time from iOS keeps the display", async () => {
    await optIn();
    const begin = bridge.beginRefreshV1;
    bridge.beginRefreshV1 = done => done(null);
    try { await go("background"); } finally { bridge.beginRefreshV1 = begin; }
    expect([ui.cleared, ui.shown.length, toggle()!.props.value]).toEqual([0, 1, true]);
  });

  it("a connection that breaks in front still ends the display", async () => {
    await optIn();
    broken = ALL;
    reload();
    await screen.settle();
    expect([ui.cleared, toggle()!.props.value]).toEqual([1, false]);
  });

  it.each(["signed out", "switched off"])("a display kept that way ends when %s", async why => {
    await leaveDuringRead(() => { broken = ALL; });
    expect(ui.cleared).toBe(0);
    if (why === "switched off") toggle()!.props.onValueChange(false);
    else useAppStore.getState().clearAuth();
    await screen.settle();
    expect(ui.cleared).toBeGreaterThan(0);
  });

  it("a sign-in token that ran out and could not be renewed while the app is leaving keeps the display", async () => {
    await leaveDuringRead(() => { down = 401; });
    expect([ui.cleared, toggle()!.props.value]).toEqual([0, true]);
  });

  it("numbers that are all zero end the display also while the app is leaving", async () => {
    await leaveDuringRead(() => {
      waiting = [];
      instead = { "/dashboard/health": () => reply({ activeRuns: 0, pendingApprovals: 0 }) };
    });
    expect(ui.cleared).toBeGreaterThan(0);
  });

  it.each(["during", "after"])("a sign-in token renewed %s the background read keeps the display, and the next push reads with the new one", async when => {
    await optIn();
    let open!: () => void;
    if (when === "during") hold = new Promise(done => { open = done; });
    await go("background");
    const renewed = randomUUID();
    useAppStore.setState({ token: renewed });
    if (when === "during") { open(); hold = null; }
    await screen.settle();
    expect([ui.cleared, toggle()!.props.value]).toEqual([0, true]);
    waiting = ["a", "b"];
    vi.mocked(fetch).mockClear();
    await push();
    expect([ui.cleared, ui.shown.at(-1)]).toEqual([0, { active: 1, pending: 2 }]);
    const sent = vi.mocked(fetch).mock.calls.map(([, init]) => new Headers(init?.headers).get("authorization"));
    expect(new Set(sent)).toEqual(new Set([`Bearer ${renewed}`]));
  });

  it.each([["an error of the server", 500], ["a refusal", 403]])("%s while the app is leaving ends the display", async (_name, status) => {
    await leaveDuringRead(() => { down = status; });
    expect(ui.cleared).toBeGreaterThan(0);
  });

  describe.each([["a reload", false], ["the poll", true]])("%s while the app is leaving", (_way, poll) => {
    it("keeps the display when only connections broke", async () => {
      await leaveDuringRead(() => { vi.mocked(fetch).mockClear(); broken = ALL; }, poll);
      expect(fetch).toHaveBeenCalled();
      expect(ui.cleared).toBe(0);
    });

    it.each<[string, string, () => unknown]>([
      ["a cut list", "/approvals", () => reply([], 200, { "X-Result-Truncated": "true" })],
      ["a list that is none", "/approvals", () => reply({})],
      ["no health numbers", "/dashboard/health", () => reply(null)],
      ["a wrong number", "/dashboard/health", () => reply({ activeRuns: -1, pendingApprovals: 1 })],
      ["a refusal of the runs", "/dashboard/runs", () => reply({ error: "no" }, 403)],
      ["a refusal of the list", "/approvals", () => reply({ error: "no" }, 403)],
    ])("ends the display for %s beside broken connections", async (_name, path, answer) => {
      await leaveDuringRead(() => { instead = { [path]: answer }; broken = ALL.filter(other => other !== path); }, poll);
      expect(ui.cleared).toBeGreaterThan(0);
    });
  });

  it.each(["inactive", "background"])("a confirmation that comes when the app is %s keeps the display, and the numbers are read again", async phase => {
    await optIn();
    let confirm!: (ok: boolean) => void;
    const publish = bridge.publishChecked;
    bridge.publishChecked = (active, pending, _a, _p, _start, done) => { ui.shown.push({ active, pending }); confirm = done; };
    try {
      reload();
      await screen.settle();
      await go("inactive");
      if (phase === "background") await go("background");
      confirm(true);
      await screen.settle();
      waiting = ["a", "b"];
      if (phase === "inactive") await go("background");
      else await push();
      expect([ui.cleared, ui.shown.at(-1)]).toEqual([0, { active: 1, pending: 2 }]);
    } finally { bridge.publishChecked = publish; }
  });

  it.each(["refused", "signed out"])("leaving with an open confirmation still ends it when %s", async why => {
    await optIn();
    let confirm!: (ok: boolean) => void;
    const publish = bridge.publishChecked;
    bridge.publishChecked = (_active, _pending, _a, _p, _start, done) => { confirm = done; };
    try {
      reload();
      await screen.settle();
      await go("inactive");
      if (why === "signed out") useAppStore.getState().setAuth("session-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
      confirm(why !== "refused");
      await screen.settle();
      expect(ui.cleared).toBeGreaterThan(0);
    } finally { bridge.publishChecked = publish; }
  });

  it("a cut list cannot be switched on", async () => {
    cut = true;
    screen = mountScreen(() => createElement(DashboardScreen));
    await screen.settle();
    expect(toggle()!.props.disabled).toBe(true);
    expect(ui.shown).toEqual([]);
  });

  it("switch off: no control, no background read", async () => {
    ui.on = false;
    screen = mountScreen(() => createElement(DashboardScreen));
    await screen.settle();
    expect(toggle()).toBeUndefined();
    const before = reads;
    await go("background");
    expect(reads).toBe(before);
  });
});

// What the device desk does: a development build with a made-up server on this Mac.
describe("a development build that talks to this Mac", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  async function build(url: string, dev: boolean) {
    vi.resetModules();
    vi.stubEnv("EXPO_PUBLIC_API_URL", url);
    vi.stubGlobal("__DEV__", dev);
    const [{ default: Screen }, store, i18n] = await Promise.all([import("../app/(tabs)/index"), import("./store"), import("./i18n")]);
    await store.useAppStore.persist.rehydrate();
    i18n.setLocale("en", { persist: false });
    store.useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
    return Screen;
  }

  it.each(["https://127.0.0.1:8796/api/v1", "http://127.0.0.1:8795/api/v1"])("reads the numbers in the background too (%s)", async url => {
    await optIn(await build(url, true));
    waiting = ["a", "b"];
    const before = reads;
    await go("background");
    expect([ui.cleared, reads - before, ui.shown.at(-1)]).toEqual([0, 1, { active: 1, pending: 2 }]);
  });

  it("a build that is given to people never starts with such an address", async () => {
    await expect(build("https://127.0.0.1:8796/api/v1", false)).rejects.toThrow(/unrecognised origin/);
  });
});
