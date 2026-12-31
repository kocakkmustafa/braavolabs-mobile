import { createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

// The banner is part of every start of the app, so the start's own work on the stored chats hangs on it.
const seal = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("react-native", () => ({ View: "View", Text: "Text", Pressable: "Pressable", Platform: { OS: "ios", select: (o: any) => o.ios },
  StyleSheet: { create: (s: unknown) => s }, AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) } }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("./store", () => ({ useAppStore: (select: Function) => select({ token: null }), getAuthSessionSnapshot: () => ({}), isAuthSessionCurrent: () => true }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ useT: () => (k: string) => k }));
vi.mock("./api", () => ({ api: {} }));
vi.mock("./notifications", () => ({ presentFindingNotification: async () => {} }));
vi.mock("expo-haptics", () => ({ notificationAsync: async () => {}, impactAsync: async () => {}, NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
vi.mock("./secureStorage", () => ({ secureStorage: {} }));
vi.mock("./relayChatStorage", () => ({ sealStoredChats: seal, forgetAllSessions: vi.fn(), loadSeenFindingSeq: vi.fn(), pruneSessionHistory: vi.fn(), saveSeenFindingSeq: vi.fn() }));

import { FindingBanner } from "../components/FindingBanner";
import { mountScreen } from "./screenMount";

let screen: ReturnType<typeof mountScreen> | null = null;
afterEach(() => { screen?.unmount(); });
it("seals once at the start what an earlier version stored, also before anybody signs in", async () => {
  screen = mountScreen(() => createElement(FindingBanner));
  await screen.settle();
  expect(seal).toHaveBeenCalledTimes(1);
});
