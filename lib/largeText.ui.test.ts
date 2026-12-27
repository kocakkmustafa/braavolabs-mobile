import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// OTO-02: the tabs at the largest text of the system. The real screens, header, filters, cards and buttons; the network
// and the native modules are synthetic. It shows what stands inside the scrolling list and how the buttons are placed,
// not the drawn picture: that is a look on a device.
const size = vi.hoisted(() => ({ width: 390, height: 844, fontScale: 1 }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "RefreshControl", "Modal", "ActivityIndicator", "Switch", "Image", "KeyboardAvoidingView"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) }, Alert: { alert: () => {} }, NativeModules: {}, Linking: { openURL: async () => {} },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) }, AccessibilityInfo: { announceForAccessibility: () => {} }, StyleSheet: { create: (s: any) => s },
  Animated: { Value: class { setValue() {} interpolate() { return 0; } }, timing: () => ({ start: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => size,
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: () => {}, replace: () => {} };
  return { useNavigation: () => navigation, useRouter: () => router, usePathname: () => "/", useLocalSearchParams: () => ({}), useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
vi.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: async () => "", randomUUID: () => "" }));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("./safeOpenUrl", () => ({ openExternalUrl: async () => {} }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => null }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "AnimatedView" }));
vi.mock("../components/OrderedReviews", () => ({ OrderedReviewsNotice: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/LockStatusControl", () => ({ LockStatusControl: () => null }));
vi.mock("../components/CompanyBuilder", () => ({ CompanyBuilder: () => null }));
vi.mock("../components/RunCostConsentSheet", () => ({ RunCostConsentSheet: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/HelmetLogo", () => ({ HelmetLogo: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import ApprovalsScreen from "../app/(tabs)/approvals";
import CompaniesScreen from "../app/(tabs)/companies";
import DashboardScreen from "../app/(tabs)/index";
import MoreScreen from "../app/(tabs)/more";
import WorkflowsScreen from "../app/(tabs)/workflows";
import { buttonsBelow, labelScale } from "./buttonRow";
import { externalCopy } from "./externalAutomationCopy";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen, type Drawn } from "./screenMount";
import { useAppStore } from "./store";

const SCREENS = { Approvals: ApprovalsScreen, Companies: CompaniesScreen, Workflows: WorkflowsScreen, More: MoreScreen, home: DashboardScreen };
const LARGEST = 3.571; // iPhone, accessibility-extra-extra-extra-large
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const spend = { id: "ap-1", runId: "run-1", type: "SPEND", status: "PENDING", description: "Send the newsletter", amountUsd: null, createdAt: "2026-01-01T00:00:00Z", metadata: {},
  details: { risk: "low", permissions: null, dataTransfer: null, reversible: true } };
const control = { ...spend, type: "EXTERNAL_CONTROL",
  controlReview: { action: "PAUSE", approvalId: "ap-1", runId: "run-1", userId: "A", connectionId: "cn-1", targetId: "flow-9", revision: "a".repeat(64) } };
let row: any;
let screen: ReturnType<typeof mountScreen>;
const text = (n: Drawn | string): string => (typeof n === "string" ? n : n.children.map(text).join(""));
const inside = (n: Drawn): Drawn[] => n.children.flatMap(c => (typeof c === "string" ? [] : [c, ...inside(c)]));
const open = async (Screen: () => any, fontScale: number, width = 390) => {
  Object.assign(size, { fontScale, width });
  screen = mountScreen(() => createElement(Screen)); await screen.settle();
};
/** The list that scrolls up and down: the only one with a wide padding at its end. */
const list = () => screen.all().find(n => n.type === "ScrollView" && !n.props.horizontal && n.props.contentContainerStyle?.paddingBottom === 32)!;
const names = (root: Drawn[]) => root.filter(n => n.type === "Text").map(text);
const buttons = (id: string) => screen.all().find(n => n.props.testID === id)!;
const pressables = (n: Drawn) => inside(n).filter(x => x.type === "Pressable");
const style = (n: Drawn) => (n.type === "Pressable" ? Object.assign({}, ...[n.props.style({ pressed: false })].flat().filter(Boolean)) : n.props.style);

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  row = spend;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    if (path.startsWith("/approvals?") && !/status=(REJECTED|APPROVED)/.test(path)) return reply(path.includes("groupBy=run")
      ? { groups: [{ runId: "run-1", runTitle: "Newsletter", approvals: [row] }], nextCursor: null } : [row]);
    if (path.startsWith("/approvals")) return reply([]);
    if (path === "/dashboard/health") return reply({ activeRuns: 0, pendingApprovals: 1 });
    if (path.startsWith("/runs?")) return reply({ runs: [], nextCursor: null });
    return reply({ error: "not part of this test" }, 500);
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("the header of a tab", () => {
  const TABS = [["Approvals", "tab.approvals"], ["Companies", "nav.companiesTitle"], ["Workflows", "nav.workflowsTitle"], ["More", "nav.more"]] as const;
  const SIZES = [[1, false], [1.353, false], [2, true], [LARGEST, true]] as const;

  it.each(TABS.flatMap(tab => SIZES.map(at => [...tab, ...at] as const)))("%s (%s) at text size %s: scrolls with the list: %s", async (name, title, fontScale, scrolls) => {
    await open(SCREENS[name] as any, fontScale);
    // The first text of the page both times; at large text also the first one of the list, else not in it.
    expect(names(screen.all())[0]).toBe(t(title));
    expect(names(inside(list()))[0] === t(title)).toBe(scrolls);
  });

  it("Approvals: the four filters go with it, before the first card, and still change the list", async () => {
    await open(ApprovalsScreen, LARGEST);
    const filters = () => inside(list()).filter(n => n.props.accessibilityRole === "tab");
    expect(filters().map(n => n.props.accessibilityLabel)).toEqual(["working", "needs_approval", "done", "stuck"].map(b => t(`inbox.bucket.${b}`)));
    const order = names(inside(list()));
    expect(order.indexOf(t("inbox.bucket.stuck"))).toBeLessThan(order.indexOf(t("inbox.approvalsTitle")));
    screen.press(t("inbox.bucket.done")); await screen.settle();
    expect(filters().find(n => n.props.accessibilityState.selected)!.props.accessibilityLabel).toBe(t("inbox.bucket.done"));
    expect(names(inside(list()))).toContain(t("inbox.emptyDone"));
    expect(list().props.refreshControl).toBeTruthy();
  });

  it("Approvals: at normal text the filters stay above the list", async () => {
    await open(ApprovalsScreen, 1);
    expect(inside(list()).some(n => n.props.accessibilityRole === "tab")).toBe(false);
    expect(screen.all().filter(n => n.props.accessibilityRole === "tab")).toHaveLength(4);
  });
});

describe("the two buttons of a decision", () => {
  const CARDS = [["Approvals", false], ["home", false], ["Approvals", true]] as const;

  it.each(CARDS.flatMap(card => [1, LARGEST].map(at => [...card, at] as const)))("%s (an outside control: %s) at text size %s: yes first, after the question, below each other only at large text", async (name, controls, fontScale) => {
    if (controls) { vi.stubEnv("EXPO_PUBLIC_EXTERNAL_AUTOMATION", "1"); row = control; }
    await open(SCREENS[name] as any, fontScale);
    const pair = buttons(controls ? "control-buttons" : "approval-buttons");
    expect(pair.props.style.flexDirection).toBe(fontScale === 1 ? "row" : "column");
    expect(pressables(pair).map(text)).toEqual(controls ? [externalCopy("approve"), externalCopy("reject")] : [t("approvals.approve"), t("approvals.deny")]);
    // In a column a share of the height would press the buttons flat.
    if (fontScale > 1) for (const n of inside(pair).filter(x => x.type === "Pressable" || x.type === "View")) expect(style(n)?.flex).toBeUndefined();
    const read = names(screen.all());
    const question = read.findIndex(x => x.includes(controls ? "flow-9" : "Send the newsletter"));
    expect(question).toBeGreaterThan(-1);
    expect(question).toBeLessThan(read.lastIndexOf(t("approvals.approve")));
  });

  /** Width of each word in parts of the font size, measured with CoreText in Geist SemiBold. */
  const REAL = { "Gönderiliyor…": 6.44, Genehmigen: 6.01, "Wysyłanie…": 5.55, Verweigern: 5.45, "Mengirim…": 5.15, Approuver: 5, Freigeben: 4.77, "Zatwierdź": 4.73, "Sending…": 4.59, Denegar: 4.07, Approve: 4 };
  it.each(Object.entries(REAL))("%s never breaks: beside the other only with room, alone never wider than its button", (word, em) => {
    for (const width of [320, 360, 375, 390, 402, 430]) for (const fontScale of [0.85, 1, 1.118, 1.3, 1.353, 1.499, 1.5, 1.786, 2, 2.643, LARGEST]) {
      const beside = (width - 72) / 2 - 36 - (fontScale < 1.5 ? 26 : 0);
      if (!buttonsBelow([word], true, width, fontScale)) expect(em * 14 * fontScale, `${width} ${fontScale}`).toBeLessThanOrEqual(beside);
      expect(Math.min(fontScale, labelScale(word, width, fontScale) ?? fontScale) * em * 14, `${width} ${fontScale}`).toBeLessThanOrEqual(width - 100);
    }
  });

  it.each(SUPPORTED_LOCALES)("%s: at normal text the buttons stay where they were", locale => {
    setLocale(locale, { persist: false });
    const card = [t("approvals.approve"), t("approvals.deny"), t("dashboard.deny")];
    const panel = [externalCopy("approve"), externalCopy("reject"), externalCopy("sending")];
    for (const width of [360, 375, 390, 402, 430]) expect(buttonsBelow(card, true, width, 1), String(width)).toBe(false);
    for (const width of [390, 402, 430]) expect(buttonsBelow(panel, true, width, 1), String(width)).toBe(false);
    for (const label of [...card, ...panel]) expect(labelScale(label, 320, 1)).toBeUndefined();
  });
});
