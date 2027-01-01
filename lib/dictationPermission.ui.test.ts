import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real dictation button with the real audio session, startDictation, store and translations. The phone is synthetic:
// its permission window takes the app out of "active", as iOS ("inactive") and Android ("background") do. Not a device test.
const phone = vi.hoisted(() => ({
  platform: { OS: "ios" }, state: "active", listeners: new Set<(next: string) => void>(), blur: new Set<() => void>(),
  answer: (_granted: boolean) => {}, fail: () => {}, mic: new Map<string, Set<(e: any) => void>>(),
  ask: vi.fn(), start: vi.fn(), stop: vi.fn(), abort: vi.fn(),
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable", Text: "Text", Modal: "Modal", ScrollView: "ScrollView", View: "View",
  Platform: phone.platform, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, NativeModules: {},
  AppState: {
    get currentState() { return phone.state; },
    addEventListener: (_: string, run: (next: string) => void) => { phone.listeners.add(run); return { remove: () => { phone.listeners.delete(run); } }; },
  },
  useColorScheme: () => "light",
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: (_: string, run: () => void) => { phone.blur.add(run); return () => { phone.blur.delete(run); }; } };
  return { useNavigation: () => navigation };
});
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path", Rect: "Rect" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./voice", async original => ({
  ...await original<typeof import("./voice")>(),
  loadVoiceModules: () => ({ speech: null, recognition: {
    requestPermissionsAsync: phone.ask, supportsOnDeviceRecognition: () => true, isRecognitionAvailable: () => true,
    start: phone.start, stop: phone.stop, abort: phone.abort,
    addListener: (event: string, run: (e: any) => void) => {
      const set = phone.mic.get(event) ?? new Set();
      phone.mic.set(event, set.add(run));
      return { remove: () => { set.delete(run); } };
    },
  } }),
}));

import { MicButton } from "../components/VoiceControls";
import { setLocale, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

let screen: ReturnType<typeof mountScreen>;
let draft: string;
const onError = vi.fn();
const app = (next: string) => { phone.state = next; [...phone.listeners].forEach(run => run(next)); };
const ended = () => [...(phone.mic.get("end") ?? [])].forEach(run => run(null));

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("token", "tenant", { id: "A", email: "a@example.invalid", name: "A" });
  phone.state = "active";
  phone.mic.clear();
  for (const fn of [phone.ask, phone.start, phone.stop, phone.abort, onError]) fn.mockReset();
  phone.ask.mockImplementation(() => new Promise((done, failed) => { phone.answer = granted => done({ granted }); phone.fail = () => failed(new Error("x")); }));
  phone.abort.mockImplementation(ended);
  draft = "Hello";
  screen = mountScreen(() => createElement(MicButton, { draft, onDraft: (text: string) => { draft = text; }, onError }));
});
afterEach(() => { screen.unmount(); vi.restoreAllMocks(); vi.useRealTimers(); });

const dictate = () => screen.press(t("voice.dictate"));
const listening = () => !!screen.button(t("voice.stopDictation"));

describe.each([["ios", "inactive"], ["android", "background"]])("the microphone question on %s", (os, covered) => {
  beforeEach(() => { phone.platform.OS = os; });

  it.each(["before", "after"])("says how to turn it on after a refusal that arrives %s the app is active again", async order => {
    dictate();
    app(covered);
    if (order === "before") { phone.answer(false); await screen.settle(); expect(onError).not.toHaveBeenCalled(); app("active"); }
    else { app("active"); phone.answer(false); }
    await screen.settle();
    expect(onError.mock.calls).toEqual([[t("voice.denied")]]);
    expect(phone.start).not.toHaveBeenCalled();
    expect([listening(), draft, phone.listeners.size]).toEqual([false, "Hello", 0]);
  });

  it("listens on the first press once allowed, and only when the app is active again", async () => {
    dictate();
    app(covered);
    phone.answer(true);
    await screen.settle();
    expect(phone.start).not.toHaveBeenCalled();
    app("active");
    await screen.settle();
    expect(phone.start).toHaveBeenCalledTimes(1);
    expect([listening(), phone.ask.mock.calls.length, onError.mock.calls.length]).toEqual([true, 1, 0]);
    // Leaving the app still stops the microphone.
    app(covered);
    expect([phone.abort.mock.calls.length, listening()]).toEqual([1, false]);
  });

  it("never listens when the app was left after the answer", async () => {
    dictate();
    app(covered);
    phone.answer(true);
    await screen.settle();
    app("background");
    app("active");
    await screen.settle();
    expect([phone.start.mock.calls.length, listening()]).toEqual([0, false]);
  });

  it("does not start by itself when the app comes back long after the answer", async () => {
    dictate();
    app(covered);
    phone.answer(true);
    await screen.settle();
    // Android pauses timers in the background: the clock decides, not the timer.
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 60_000);
    app("active");
    await screen.settle();
    expect([phone.start.mock.calls.length, listening()]).toEqual([0, false]);
  });

  it("gives the button back when the app does not become active", async () => {
    vi.useFakeTimers();
    dictate();
    app(covered);
    phone.answer(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([phone.start.mock.calls.length, listening(), phone.listeners.size]).toEqual([0, false, 0]);
  });

  it.each(["screen", "account", "unmount"])("drops the question when the %s goes", async what => {
    dictate();
    app(covered);
    if (what === "screen") [...phone.blur].forEach(run => run());
    else if (what === "account") useAppStore.getState().clearAuth();
    else screen.unmount();
    phone.answer(true);
    app("active");
    await new Promise(done => setTimeout(done, 10));
    expect([phone.start.mock.calls.length, onError.mock.calls.length, phone.listeners.size]).toEqual([0, 0, 0]);
  });

  it("treats a question that fails as a refusal", async () => {
    dictate();
    app(covered);
    phone.fail();
    app("active");
    await screen.settle();
    expect(onError.mock.calls).toEqual([[t("voice.denied")]]);
  });
});

it("iOS: two questions in a row are one press", async () => {
  phone.platform.OS = "ios";
  dictate();
  for (const next of ["inactive", "active", "inactive"]) app(next);
  phone.answer(true);
  app("active");
  await screen.settle();
  expect([phone.start.mock.calls.length, listening()]).toEqual([1, true]);
});

it("iOS: covered once more while the app is coming back is not leaving it", async () => {
  phone.platform.OS = "ios";
  dictate();
  app("inactive");
  phone.answer(true);
  await screen.settle();
  app("inactive");
  app("active");
  await screen.settle();
  expect([phone.start.mock.calls.length, listening()]).toEqual([1, true]);
});

it("iOS: leaving the app while the question is open ends the dictation", async () => {
  phone.platform.OS = "ios";
  dictate();
  app("inactive");
  app("background");
  expect(listening()).toBe(false);
  app("active");
  phone.answer(true);
  await screen.settle();
  expect([phone.start.mock.calls.length, onError.mock.calls.length]).toEqual([0, 0]);
});

it("Android: never listens in the background while the question is open", async () => {
  phone.platform.OS = "android";
  dictate();
  app("background"); // the window, or the home button: Android reports the same
  phone.answer(true);
  await screen.settle();
  expect(phone.start).not.toHaveBeenCalled();
});
