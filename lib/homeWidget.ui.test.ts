import { createElement, Fragment } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// MOB-11: the real sync and the real row in the notification settings, with the switch on. The network and the native
// module are synthetic. Not a device test.
const ui = vi.hoisted(() => ({
  os: "ios", pad: false, language: null as string | null, on: true, module: true, watchers: new Set<(state: string) => void>(), wake: null as null | (() => void),
  shown: null as number | null, why: null as string | null, open: new Set<string>(), kept: new Map<string, string>(),
}));
const hold = vi.hoisted(() => ({ storage: Promise.resolve() as Promise<unknown>, go: (() => {}) as (value?: unknown) => void }));
const bridge = vi.hoisted(() => ({
  beginV1: (done: (ticket: string) => void) => { ui.open.add("t"); done("t"); },
  publishV1: (ticket: string, pending: number, done: (ok: boolean) => void) => { const ok = ui.open.has(ticket); if (ok) { ui.shown = pending; ui.why = null; } done(ok); },
  offlineV1: (ticket: string) => { if (ui.open.has(ticket)) ui.why = "offline"; },
  endV1: (ticket: string) => { ui.open.delete(ticket); },
  languageV1: (tag: string) => { ui.language = tag; },
  waitForWakeV1: (run: () => void) => { ui.wake = run; },
  clearV1: (why: string) => { ui.shown = null; ui.why = why; ui.wake = null; ui.open.clear(); },
}));
vi.mock("react-native", () => ({
  View: "View", Text: "Text", Pressable: "Pressable", Animated: {}, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  Platform: { get OS() { return ui.os; }, get isPad() { return ui.pad; } },
  AppState: { currentState: "active", addEventListener: (_: string, cb: (state: string) => void) => { ui.watchers.add(cb); return { remove: () => ui.watchers.delete(cb) }; } },
  NativeModules: { get BraavoHomeWidget() { return ui.module ? bridge : undefined; } },
  useColorScheme: () => "light",
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: async (name: string) => { await hold.storage; return ui.kept.get(name) ?? null; },
  setItem: async (name: string, value: string) => { ui.kept.set(name, value); },
  removeItem: async (name: string) => { ui.kept.delete(name); },
} }));
vi.mock("./homeWidget", async original => ({ ...await original<typeof import("./homeWidget")>(), get HOME_WIDGET() { return ui.on; } }));
vi.mock("../components/GlassCard", () => ({ GlassCard: "GlassCard" }));
vi.mock("../components/Toggle", () => ({ Toggle: "Toggle" }));

import { HomeWidgetRow, HomeWidgetSync } from "../components/HomeWidget";
import { useHomeWidget } from "./homeWidget";
import { setLocale } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
let waiting: number;
let status: number;
let asked: string[];
let screen: ReturnType<typeof mountScreen> | undefined;
const signIn = (user: string | null) => useAppStore.setState({
  token: user && `session-of-${user}`, user: user ? { id: user, email: `${user}@example.test` } as never : null,
  tenantId: user && `room-${user}`, sessionGeneration: useAppStore.getState().sessionGeneration + 1,
});
const toggle = () => screen!.all().find(n => n.type === "Toggle");
const owner = () => ui.kept.get("homeWidgetOwner") ?? null;
async function mount() {
  screen = mountScreen(() => createElement(Fragment, null, createElement(HomeWidgetSync), createElement(HomeWidgetRow)));
  await screen.settle();
}

beforeEach(() => {
  Object.assign(ui, { os: "ios", pad: false, language: null, on: true, module: true, wake: null, shown: null, why: null });
  ui.watchers.clear(); ui.open.clear(); ui.kept.clear();
  waiting = 2; status = 200; asked = [];
  useHomeWidget.setState({ state: "off", set: () => {} });
  signIn("ada");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(new URL(url).pathname);
    if (url.includes("/dashboard/health")) return reply({ pendingApprovals: waiting }, status);
    return reply(Array.from({ length: waiting }, (_, n) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, status: "PENDING" })), status);
  }));
});
afterEach(() => { screen?.unmount(); screen = undefined; vi.unstubAllGlobals(); });

it.each([["the switch is off", { on: false }], ["the phone is an Android", { os: "android" }], ["it is an iPad", { pad: true }], ["the build has no native part", { module: false }]])(
  "draws nothing and asks nothing when %s", async (_, change) => {
    ui.kept.set("homeWidgetOwner", JSON.stringify(["ada", "room-ada"]));
    Object.assign(ui, change);
    await mount();
    expect(toggle()).toBeUndefined();
    expect(asked).toEqual([]);
    expect(ui.watchers.size).toBe(0);
  });

it("the person turns it on; the number follows when the app is left and at a push", async () => {
  await mount();
  expect(toggle()!.props.value).toBe(false);
  expect(asked).toEqual([]);
  toggle()!.props.onValueChange(true);
  await screen!.settle();
  expect(toggle()!.props.value).toBe(true);
  expect(ui.shown).toBe(2);
  expect(owner()).toBe(JSON.stringify(["ada", "room-ada"]));
  waiting = 1;
  [...ui.watchers].forEach(cb => cb("background"));
  await screen!.settle();
  expect(ui.shown).toBe(1);
  waiting = 3;
  ui.wake!();
  await screen!.settle();
  expect(ui.shown).toBe(3);
  toggle()!.props.onValueChange(false);
  await screen!.settle();
  expect([ui.shown, ui.wake, owner(), toggle()!.props.value]).toEqual([null, null, null, false]);
});

it("without a connection the number keeps its time and the widget says so", async () => {
  await mount();
  toggle()!.props.onValueChange(true);
  await screen!.settle();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Network request failed"); }));
  [...ui.watchers].forEach(cb => cb("background"));
  await screen!.settle();
  expect([ui.shown, ui.why]).toEqual([2, "offline"]);
});

it("a sign-in that ran out takes the number away, and its renewal in the open app brings the new one", async () => {
  await mount();
  toggle()!.props.onValueChange(true);
  await screen!.settle();
  status = 401;
  ui.wake!();
  await screen!.settle();
  expect([ui.shown, ui.why]).toEqual([null, "old"]);
  status = 200;
  waiting = 4;
  useAppStore.setState({ token: "renewed-session" });
  await screen!.settle();
  expect(ui.shown).toBe(4);
});

it("the number goes at the sign-out also when an error screen has replaced the app", async () => {
  await mount();
  toggle()!.props.onValueChange(true);
  await screen!.settle();
  screen!.unmount();
  screen = undefined;
  expect(ui.shown).toBe(2);
  useAppStore.getState().clearAuth();
  expect([ui.shown, ui.why]).toEqual([null, "signedOut"]);
});

it("the widget follows the language of the app", async () => {
  setLocale("ar", { persist: false });
  await mount();
  expect(ui.language).toBe("ar");
  setLocale("es-419", { persist: false });
  await screen!.settle();
  expect(ui.language).toBe("es");
  setLocale("en", { persist: false });
});

it("says that it could not be filled and stays off", async () => {
  status = 500;
  await mount();
  toggle()!.props.onValueChange(true);
  await screen!.settle();
  expect(toggle()!.props.value).toBe(false);
  expect(screen!.all().some(n => n.type === "Text" && n.props.accessibilityLiveRegion === "polite")).toBe(true);
  expect(owner()).toBeNull();
});

it.each<[string, () => void, string]>([
  ["the sign-out", () => signIn(null), "signedOut"],
  ["another account", () => signIn("bob"), "off"],
  ["the end of the session, a closed or a deleted account (clearAuth)", () => useAppStore.getState().clearAuth(), "signedOut"],
  ["another company", () => useAppStore.getState().setAuth("next-session", "room-two", useAppStore.getState().user), "off"],
  ["a company that is gone", () => useAppStore.setState({ tenantId: null }), "noCompany"],
])("%s takes the number away and turns it off", async (_, leave, why) => {
  await mount();
  toggle()!.props.onValueChange(true);
  await screen!.settle();
  expect(ui.shown).toBe(2);
  // The number is gone before the storage answers.
  hold.storage = new Promise(done => { hold.go = done; });
  leave();
  await screen!.settle();
  expect([ui.shown, ui.wake, ui.why]).toEqual([null, null, why]);
  hold.go();
  await screen!.settle();
  expect([ui.shown, ui.wake, owner()]).toEqual([null, null, null]);
  expect(toggle()!.props.value).toBe(false);
});
