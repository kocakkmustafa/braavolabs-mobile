import { createElement, useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// What the screen reader is told: the real screens with the real api client, store and texts over a synthetic server.
// Not a device test: it proves the properties the screens give to the system, not how a screen reader sounds.
const routes = vi.hoisted(() => ({ pushed: [] as unknown[], opened: 0 }));
vi.mock("expo-video", () => ({ useVideoPlayer: () => ({}), VideoView: "VideoView" }));
vi.mock("expo-file-system", () => ({ Directory: class {}, File: class {}, Paths: {} }));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: async () => ({}), WebBrowserPresentationStyle: {} }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator", "RefreshControl"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { announceForAccessibility: () => {}, isScreenReaderEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
  I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  Linking: { openSettings: async () => { routes.opened++; } }, Alert: { alert: () => {} },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: (to: unknown) => { routes.pushed.push(to); }, replace: () => {}, back: () => {} };
  return { router, useNavigation: () => navigation, useRouter: () => router, useLocalSearchParams: () => ({ id: "run-1" }), useFocusEffect: (fn: any) => useEffect(fn, [fn]) };
});
vi.mock("expo-notifications", () => ({ getPermissionsAsync: async () => ({ status: "denied", granted: false }) }));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("expo-crypto", () => ({ digest: async () => new ArrayBuffer(32), CryptoDigestAlgorithm: { SHA256: "SHA-256" } }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useFocusPoll", () => ({ useFocusPoll: (load: () => unknown, { enabled = true }: any) => {
  useEffect(() => { if (enabled) void load(); }, [enabled]);
  return { lastUpdated: null };
} }));
vi.mock("./offlineFallback", () => ({ withOfflineFallback: async (fn: any) => ({ ran: true, result: await fn() }) }));
vi.mock("./notifications", () => ({ NOTIFICATION_TOOLS: false, hasPushSessionAuthority: () => true }));
// Parts of the screens that have no part in what is tested here.
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/Header", () => ({ Header: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/BrandMascot", () => ({ BrandMascot: () => null }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => null }));
vi.mock("../components/ReportOutput", () => ({ ReportOutputRow: () => null }));
vi.mock("../components/RunChat", () => ({ RunChat: () => null }));
vi.mock("../components/HomeWidget", () => ({ HomeWidgetRow: () => null }));
vi.mock("../components/Toggle", () => ({ Toggle: () => null }));
vi.mock("../components/ExternalAutomationPanel", () => ({ ExternalAutomationPanel: () => null, HeldControls: () => null }));

import HomeScreen from "../app/(tabs)/index";
import RunScreen from "../app/runs/[id]";
import NotificationsSettings from "../app/settings/notifications";
import { EmailVerifyBanner } from "../components/EmailVerifyBanner";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen, type Drawn } from "./screenMount";
import { useAppStore } from "./store";

const T0 = "2026-12-31T08:00:00.000Z";
const reply = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
let run: Record<string, unknown>;
let screen: ReturnType<typeof mountScreen>;

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  routes.pushed.length = 0;
  routes.opened = 0;
  run = { id: "run-1", companyId: "company-1", status: "RUNNING", createdAt: T0, startedAt: T0, steps: [], approvals: [], pipeline: { id: "p1", name: "Report" } };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = String(url).replace(/^.*\/api\/v1/, "").split("?")[0];
    if (path === "/runs/run-1") return reply(structuredClone(run));
    if (path === "/dashboard/runs") return reply({ runs: [structuredClone(run)], total: 1 });
    if (path === "/companies" || path === "/approvals" || path === "/activity") return reply([]);
    if (path === "/notifications/preferences") return reply({ approvals: true, risks: true, runs: true, drafts: true });
    return reply({});
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

const open = async (draw: () => ReactNode) => {
  screen = mountScreen(draw);
  await screen.settle();
};
const text = (node: Drawn | string): string => typeof node === "string" ? node : node.children.map(text).join("");
const pressable = (shown: string) => {
  const found = screen.all().filter(node => node.type === "Pressable" && text(node).includes(shown));
  expect(found, shown).toHaveLength(1);
  return found[0]!;
};

it("announces a running run on the home screen as a button", async () => {
  await open(() => createElement(HomeScreen));
  const row = pressable("run_run-1");
  expect(row.props.accessibilityRole).toBe("button");
  row.props.onPress();
  expect(routes.pushed).toEqual([expect.stringContaining("run-1")]);
});

it("announces the explain control of a failed run as a button", async () => {
  run = { ...run, status: "FAILED", error: "Synthetic failure" };
  await open(() => createElement(RunScreen));
  expect(pressable(t("runExplain.button")).props.accessibilityRole).toBe("button");
});

it("announces the way to the phone's settings as a button", async () => {
  await open(() => createElement(NotificationsSettings));
  const link = pressable(t("notifications.openSettings"));
  expect(link.props.accessibilityRole).toBe("button");
  link.props.onPress();
  expect(routes.opened).toBe(1);
});

it("announces the resend control of the e-mail reminder as a button", async () => {
  await open(() => createElement(EmailVerifyBanner, { token: "session-A", email: "a@example.invalid" }));
  expect(pressable(t("verifyBanner.cta")).props.accessibilityRole).toBe("button");
});

it.each(SUPPORTED_LOCALES)("gives the answer field of a run a name of its own (%s)", async locale => {
  setLocale(locale, { persist: false });
  run = { ...run, status: "WAITING_APPROVAL", approvals: [{ id: "a1", type: "INPUT", status: "PENDING", description: "Synthetic question" }] };
  await open(() => createElement(RunScreen));
  const field = screen.all().filter(node => node.type === "TextInput" && node.props.placeholder === t("runDetail.answerPlaceholder"));
  expect(field).toHaveLength(1);
  const name = field[0]!.props.accessibilityLabel;
  expect(name).toBe(t("runDetail.answerLabel"));
  expect(name).not.toBe("runDetail.answerLabel");
  expect(name).not.toBe(t("runDetail.answerPlaceholder"));
  // Each language has its own words: none falls back to the English ones.
  if (locale !== "en") {
    setLocale("en", { persist: false });
    expect(name).not.toBe(t("runDetail.answerLabel"));
  }
});
