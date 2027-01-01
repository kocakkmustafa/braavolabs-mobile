import { createElement, useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// What the screens say about why: a question that returns and a run that waits. Real screens with the real api client,
// store and texts over a synthetic server.
const routes = vi.hoisted(() => ({ pushed: [] as unknown[] }));
vi.mock("expo-video", () => ({ useVideoPlayer: () => ({}), VideoView: "VideoView" }));
vi.mock("expo-file-system", () => ({ Directory: class {}, File: class {}, Paths: {} }));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: async () => ({}), WebBrowserPresentationStyle: {} }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator", "RefreshControl"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { announceForAccessibility: () => {}, isScreenReaderEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
  I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  Linking: {}, Alert: { alert: () => {} },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: (to: unknown) => { routes.pushed.push(to); }, replace: () => {}, back: () => {} };
  return { router, usePathname: () => "/", useGlobalSearchParams: () => ({}), useNavigation: () => navigation, useRouter: () => router, useLocalSearchParams: () => ({ id: "run-1" }), useFocusEffect: (fn: any) => useEffect(fn, [fn]) };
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
import ApprovalsScreen from "../app/(tabs)/approvals";
import { askedAgainKey } from "./approvalOpen";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen, type Drawn } from "./screenMount";
import { useAppStore } from "./store";

const T0 = "2026-12-31T08:00:00.000Z";
const reply = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
let run: Record<string, unknown>;
let cards: Record<string, unknown>[];
let screen: ReturnType<typeof mountScreen>;

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  routes.pushed.length = 0;
  cards = [];
  run = { id: "run-1", companyId: "company-1", status: "RUNNING", createdAt: T0, startedAt: T0, steps: [], approvals: [], pipeline: { id: "p1", name: "Report" } };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = String(url).replace(/^.*\/api\/v1/, "").split("?")[0];
    if (path === "/runs/run-1") return reply(structuredClone(run));
    if (path === "/dashboard/runs") return reply({ runs: [structuredClone(run)], total: 1 });
    // The inbox asks for the waiting cards grouped by run, the home screen for a flat list.
    if (String(url).includes("groupBy=run")) return reply({ groups: [{ runId: "run-1", runTitle: "Report", approvals: structuredClone(cards) }], nextCursor: null });
    if (path === "/approvals") return reply(String(url).includes("status=PENDING") ? structuredClone(cards) : []);
    if (path === "/companies" || path === "/activity") return reply([]);
    return reply({});
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

const open = async (draw: () => ReactNode) => {
  screen = mountScreen(draw);
  await screen.settle();
};
const text = (node: Drawn | string): string => typeof node === "string" ? node : node.children.map(text).join("");
const shown = () => screen.all().filter(node => node.type === "Text").map(text);
const card = (extra: Record<string, unknown> = {}) => ({ id: "a1", runId: "run-1", type: "SPEND", status: "PENDING", description: "Synthetic action",
  createdAt: T0, metadata: {}, ...extra });
const SCREENS = [["home", HomeScreen], ["approvals", ApprovalsScreen]] as const;

it.each(SCREENS)("says on the %s screen why an approved question is asked again", async (_name, Screen) => {
  cards = [card({ askedAgain: "approver_right_lost" })];
  await open(() => createElement(Screen));
  expect(shown().filter(line => line.includes("Synthetic action"))).not.toHaveLength(0);
  expect(shown()).toContain(t("approvals.askedAgain"));
});

it.each(SCREENS)("adds no such line on the %s screen for another card or a reason it does not know", async (_name, Screen) => {
  cards = [card(), card({ id: "a2", askedAgain: "something_else" })];
  await open(() => createElement(Screen));
  expect(shown().filter(line => line.includes("Synthetic action"))).not.toHaveLength(0);
  expect(shown()).not.toContain(t("approvals.askedAgain"));
});

it("says it only while the card still waits for an answer", () => {
  const again = { askedAgain: "approver_right_lost" };
  expect(askedAgainKey({ ...again, status: "PENDING" })).toBe("approvals.askedAgain");
  for (const status of ["APPROVED", "REJECTED", "EXPIRED"]) expect(askedAgainKey({ ...again, status })).toBeNull();
});

const runScreen = async (extra: Record<string, unknown>) => {
  run = { ...run, ...extra };
  await open(() => createElement(RunScreen));
};
// The name is drawn as a part of its own inside the sentence, between direction marks where they are needed.
const said = () => shown().map(line => line.replace(/[\u200e\u200f\u2068\u2069]/g, ""));

it("says which milestone a paused run waits for", async () => {
  await runScreen({ status: "PAUSED", waitingFor: { kind: "milestone", name: "Draft check" } });
  expect(said()).toContain("Paused: waits for an independent check of a milestone: Draft check");
});

it("says that a milestone is waited for when it has no name", async () => {
  await runScreen({ status: "PAUSED", waitingFor: { kind: "milestone", name: ["Draft check"] } });
  expect(said()).toContain("Paused: waits for an independent check of a milestone.");
});

it("draws a sign that shows nothing in a milestone name and cuts a very long one", async () => {
  await runScreen({ status: "PAUSED", waitingFor: { kind: "milestone", name: "a\u202eb" + "x".repeat(400) } });
  const line = said().find(entry => entry.startsWith("Paused: waits"))!;
  expect(line).not.toContain("\u202e");
  expect(line).not.toContain("x".repeat(160));
  expect(line).toContain("x".repeat(100));
});

it.each([
  ["a run that goes on", { status: "RUNNING", waitingFor: { kind: "milestone", name: "Draft check" } }],
  ["a run that is paused for another reason", { status: "PAUSED" }],
  ["a kind it does not know", { status: "PAUSED", waitingFor: { kind: "other", name: "Draft check" } }],
])("names no milestone for %s", async (_name, extra) => {
  await runScreen(extra);
  expect(said().filter(line => line.includes("independent check"))).toEqual([]);
});

it.each(SUPPORTED_LOCALES)("has its own words for both reasons (%s)", locale => {
  const keys = ["approvals.askedAgain", "runDetail.waitsMilestone", "runDetail.waitsMilestoneUnnamed"];
  const english = keys.map(key => t(key, { name: "N" }));
  setLocale(locale, { persist: false });
  keys.forEach((key, i) => {
    const words = t(key, { name: "N" });
    expect(words).not.toBe(key);
    if (locale !== "en") expect(words).not.toBe(english[i]);
  });
  expect(t("runDetail.waitsMilestone", { name: "N" })).toContain("N");
});
