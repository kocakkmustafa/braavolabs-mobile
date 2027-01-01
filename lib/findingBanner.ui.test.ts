import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

// The banner is part of every start of the app, so the start's own work on the stored chats hangs on it.
const seal = vi.hoisted(() => vi.fn(async () => {}));
const active = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => [] as ((state: string) => void)[]);
vi.mock("react-native", () => ({ View: "View", Text: "Text", Pressable: "Pressable", Platform: { OS: "ios", select: (o: any) => o.ios },
  StyleSheet: { create: (s: unknown) => s }, AppState: { currentState: "active", addEventListener: (_: string, heard: (state: string) => void) => { listeners.push(heard); return { remove: () => {} }; } } }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("./store", () => ({ useAppStore: (select: Function) => select({ token: null }), getAuthSessionSnapshot: () => ({}), isAuthSessionCurrent: () => true }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ useT: () => (k: string) => k }));
vi.mock("./api", () => ({ api: {} }));
vi.mock("./notifications", () => ({ presentFindingNotification: async () => {} }));
vi.mock("expo-haptics", () => ({ notificationAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
vi.mock("./secureStorage", () => ({ secureStorage: {} }));
vi.mock("./relayChatStorage", () => ({ sealStoredChats: seal, setSentAppActive: active, forgetAllSessions: vi.fn(), loadSeenFindingSeq: vi.fn(), pruneSessionHistory: vi.fn(), saveSeenFindingSeq: vi.fn() }));

import { FindingBanner } from "../components/FindingBanner";
import { mountScreen } from "./screenMount";

let screen: ReturnType<typeof mountScreen> | null = null;
afterEach(() => { screen?.unmount(); });
it("seals once at the start what an earlier version stored, also before anybody signs in", async () => {
  screen = mountScreen(() => createElement(FindingBanner));
  await screen.settle();
  expect(seal).toHaveBeenCalledTimes(1);
});

it("tells the chat storage when the app leaves the front and returns", async () => {
  listeners.length = 0;
  screen = mountScreen(() => createElement(FindingBanner));
  await screen.settle();
  for (const state of ["inactive", "background", "active"]) listeners.forEach(heard => heard(state));
  expect(active.mock.calls).toEqual([[false], [false], [true]]);
});
