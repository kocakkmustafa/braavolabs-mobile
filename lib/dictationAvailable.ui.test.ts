import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mountScreen } from "./screenMount";

// A phone can report speech recognition as unavailable when the app starts and as available a moment later. The real
// button and the real loadVoiceModules rules; the phone is synthetic. Not a device test.
const phone = vi.hoisted(() => ({ available: false, asked: 0, state: "active", listeners: new Set<(next: string) => void>() }));
vi.mock("react-native", () => ({
  Pressable: "Pressable", Text: "Text", Modal: "Modal", ScrollView: "ScrollView", View: "View",
  Platform: { OS: "ios" }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, NativeModules: {},
  AppState: {
    get currentState() { return phone.state; },
    addEventListener: (_: string, run: (next: string) => void) => { phone.listeners.add(run); return { remove: () => { phone.listeners.delete(run); } }; },
  },
  useColorScheme: () => "light",
}));
vi.mock("expo-router", () => ({ useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }) }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path", Rect: "Rect" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./voice", async original => {
  const real = await original<typeof import("./voice")>();
  const mic = { start: () => {}, isRecognitionAvailable: () => { phone.asked++; return phone.available; } };
  return { ...real, loadVoiceModules: (os: string) => real.loadVoiceModules(os, { recognition: () => mic as any, speech: () => undefined }) };
});

let screen: ReturnType<typeof mountScreen>;
let shown: () => boolean;
beforeEach(async () => {
  Object.assign(phone, { available: false, asked: 0, state: "active" });
  phone.listeners.clear();
  vi.resetModules(); // a fresh start of the app
  const { MicButton } = await import("../components/VoiceControls");
  const { setLocale, t } = await import("./i18n");
  setLocale("en", { persist: false });
  vi.useFakeTimers();
  screen = mountScreen(() => createElement(MicButton, { draft: "", onDraft: () => {} }));
  shown = () => !!screen.button(t("voice.dictate"));
});
afterEach(() => { screen.unmount(); vi.useRealTimers(); });

it("shows the button once the phone says recognition is available, and stops asking", () => {
  expect(shown()).toBe(false);
  phone.available = true;
  vi.advanceTimersByTime(5_000);
  expect(shown()).toBe(true);
  const asked = phone.asked;
  vi.advanceTimersByTime(600_000);
  expect([phone.asked, phone.listeners.size]).toEqual([asked, 0]);
});

it("does not ask for ever, and asks again when the app becomes active", () => {
  vi.advanceTimersByTime(600_000);
  const asked = phone.asked;
  expect(asked).toBeLessThan(12);
  vi.advanceTimersByTime(600_000);
  expect([phone.asked, shown()]).toEqual([asked, false]);
  phone.available = true;
  phone.listeners.forEach(run => run("active"));
  expect(shown()).toBe(true);
});

it("stops asking when the screen goes", () => {
  screen.unmount();
  const asked = phone.asked;
  vi.advanceTimersByTime(600_000);
  expect([phone.asked, phone.listeners.size]).toEqual([asked, 0]);
});
