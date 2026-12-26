import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MOB-08: the real shell (DrawerHost) with the real home screen in it, DECISION_QUEUE_V2 on (and once off): the queue
// badge, the consequence text before approve or deny, and amounts under one cent. Real store, api client, translations
// and decision path; the network and the native modules are synthetic. Not a device test.
const ui = vi.hoisted(() => ({ v2: true, appState: new Set<(state: string) => void>(), replace: vi.fn(), push: vi.fn(), alert: vi.fn() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "KeyboardAvoidingView", "ScrollView", "RefreshControl", "Modal", "ActivityIndicator", "Switch", "Image"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: (_: string, cb: (state: string) => void) => { ui.appState.add(cb); return { remove: () => ui.appState.delete(cb) }; } }, Alert: { alert: ui.alert }, NativeModules: {},
  BackHandler: { addEventListener: () => ({ remove: () => {} }) }, AccessibilityInfo: {},
  Animated: { Value: class { setValue() {} interpolate() { return 0; } }, timing: () => ({ start: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: ui.push, replace: ui.replace };
  return { useNavigation: () => navigation, useRouter: () => router, usePathname: () => "/", useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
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
vi.mock("./decisionQueueConfig", async original => ({ ...await original<typeof import("./decisionQueueConfig")>(), get DECISION_QUEUE_V2() { return ui.v2; } }));
// Neighbours with no part in this path.
// The phone key of the external control card (OTO-02): no paired phone here.
vi.mock("expo-crypto", () => ({}));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => null }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "AnimatedView" }));
vi.mock("../components/DrawerExtras", () => ({ DrawerExtras: () => null, DrawerSettingsButton: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/Header", () => ({ Header: () => null }));
vi.mock("../components/LockStatusControl", () => ({ LockStatusControl: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import DashboardScreen from "../app/(tabs)/index";
import { DrawerHost } from "../components/DrawerHost";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen, type Drawn } from "./screenMount";
import { useAppStore } from "./store";

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, runId: `run-${id}`, type: "SPEND", status: "PENDING", description: `Request ${id}`, amountUsd: null, createdAt: "2026-01-01T00:00:00Z",
  metadata: {}, details: { risk: "low", reversible: true }, ...extra,
});
const reply = (body: unknown, status = 200, headers = {}) => ({ ok: status < 300, status, headers: new Headers(headers), json: async () => body, text: async () => JSON.stringify(body) });
let server: { rows: ReturnType<typeof row>[]; cursor: string | null; badgeFails: boolean };
let requests: string[];
let screen: ReturnType<typeof mountScreen>;

const badgeReads = () => requests.filter(r => r.startsWith("GET /approvals?") && r.includes("limit=100"));
const inside = (n: Drawn | string): string => (typeof n === "string" ? n : n.children.map(inside).join("|"));
const byId = (id: string) => screen.all().filter(n => n.props.testID === id);
const badge = () => byId("queue-badge").map(inside);
const labels = () => screen.all().filter(n => n.type === "Pressable").map(n => n.props.accessibilityLabel);
async function mount() {
  screen = mountScreen(() => createElement(DrawerHost, null, createElement(DashboardScreen)));
  await screen.settle();
}

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  ui.v2 = true;
  ui.alert.mockReset(); ui.push.mockReset(); ui.replace.mockReset();
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  server = { rows: [], cursor: null, badgeFails: false };
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    requests.push(`${init.method ?? "GET"} ${path}`);
    if (path.startsWith("/approvals?")) {
      if (!path.includes("limit=")) return reply(server.rows);
      return server.badgeFails ? reply({ error: "down" }, 500) : reply(server.rows, 200, server.cursor ? { "X-Next-Cursor": server.cursor } : {});
    }
    if (/^\/approvals\/[^/]+\/decide$/.test(path)) return reply({ success: true, decision: JSON.parse(init.body).decision });
    if (path === "/dashboard/health") return reply({ activeRuns: 0, pendingApprovals: server.rows.length });
    if (path === "/companies") return reply([{ id: "co-1", name: "Synthetic", status: "ACTIVE" }]);
    return reply({ error: "not part of this test" }, 500);
  }));
});
afterEach(() => { screen.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

describe("queue badge, DECISION_QUEUE_V2 on", () => {
  it("counts what waits for a decision, on the Approvals row and the menu button, spoken too", async () => {
    server.rows = [row("a"), row("b", { type: "INPUT" }), row("c", { status: "EXPIRED" })];
    await mount();
    expect(badge()).toEqual(["2"]);
    expect(byId("queue-badge-dot")).toHaveLength(1);
    const spoken = `${t("dashboard.pendingApprovals")}: 2`;
    expect(labels()).toContain(`${t("tab.approvals")}, ${spoken}`);
    expect(labels()).toContain(`${t("drawer.menuA11y")}, ${spoken}`);
    expect(labels()).toContain(t("tab.workflows"));
  });

  it("nothing waiting: no badge and plain labels", async () => {
    await mount();
    expect(badgeReads()).toHaveLength(1);
    expect(badge()).toEqual([]);
    expect(byId("queue-badge-dot")).toEqual([]);
    expect(labels()).toContain(t("tab.approvals"));
    expect(labels()).toContain(t("drawer.menuA11y"));
  });

  it("a failed read shows no badge, never a made-up number", async () => {
    server.rows = [row("a")];
    server.badgeFails = true;
    await mount();
    expect(badgeReads().length).toBeGreaterThan(0);
    expect(badge()).toEqual([]);
  });

  it("a later failed read takes the old number away", async () => {
    server.rows = [row("a")];
    await mount();
    expect(badge()).toEqual(["1"]);
    server.badgeFails = true;
    const reads = badgeReads().length;
    // Away and back: the next read starts at once.
    for (const state of ["background", "active"]) [...ui.appState].forEach(cb => cb(state));
    await screen.settle();
    expect(badgeReads().length).toBeGreaterThan(reads);
    expect(badge()).toEqual([]);
  });

  it.each([[2, "next", "2+"], [100, null, "99+"], [100, "next", "99+"], [99, null, "99"]])("%i rows, next page %s: %s", async (n, cursor, shown) => {
    server.rows = Array.from({ length: n }, (_, i) => row(`r${i}`));
    server.cursor = cursor;
    await mount();
    expect(badge()).toEqual([shown]);
  });

  it("another account never sees the count of the last one", async () => {
    server.rows = [row("a")];
    await mount();
    expect(badge()).toEqual(["1"]);
    server.rows = [];
    useAppStore.getState().setAuth("token-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    expect(badge()).toEqual([]);
  });

  it("a decision on the home card lowers the badge at once, without a new read", async () => {
    server.rows = [row("a", { type: "HANDOFF" }), row("b", { type: "HANDOFF" })];
    await mount();
    expect(badge()).toEqual(["2"]);
    const reads = badgeReads().length;
    screen.press(`${t("dashboard.deny")}: Request a`);
    ui.alert.mock.calls.at(-1)![2].find((b: any) => b.style !== "cancel").onPress();
    await screen.settle();
    expect(requests).toContain("POST /approvals/a/decide");
    expect(badge()).toEqual(["1"]);
    expect(badgeReads()).toHaveLength(reads);
  });
});

describe("home card, DECISION_QUEUE_V2 on", () => {
  it.each([
    ["SPEND", "approvals.consequence.approve.spend", "approvals.consequence.reject.cancel"],
    ["EXTERNAL_CONTROL", "approvals.consequence.approve.external", "approvals.consequence.reject.cancel"],
    ["HANDOFF", "approvals.consequence.approve.handoff", "approvals.consequence.reject.handoff"],
    ["SANDBOX_ESCAPE", "approvals.consequence.approve.resume", "approvals.consequence.reject.sandbox"],
  ])("%s: says what approve and deny will do, above the two buttons", async (type, approve, reject) => {
    server.rows = [row("a", { type, amountUsd: type === "SPEND" ? "12.5" : null,
      ...(type === "SANDBOX_ESCAPE" ? { details: { dataTransferStructured: { kind: "sandbox_escape", target: "/tmp/x" } } } : {}) })];
    // This card draws no target of an escape, so its yes stands behind the full card.
    const yes = type === "SANDBOX_ESCAPE" ? "approvals.openDetails" : "approvals.approve";
    await mount();
    const [block] = byId("approval-consequences");
    expect(inside(block)).toBe([t("approvals.consequence.ifApprove"), t(approve), t("approvals.consequence.ifReject"), t(reject)].join("|"));
    const order = screen.all();
    const button = order.findIndex(n => n.props.accessibilityLabel === `${t(yes)}: Request a`);
    expect(button).toBeGreaterThan(order.findIndex(n => n.props.testID === "approval-consequences"));
  });

  it("a sandbox escape whose target cannot be read has no Approve on this card", async () => {
    server.rows = [row("a", { type: "SANDBOX_ESCAPE" })];
    await mount();
    const names = screen.all().map(n => n.props.accessibilityLabel).filter(Boolean).join("|");
    expect(names).not.toContain(t("approvals.approve"));
    expect(screen.texts()).toContain(t("approvals.openDetails"));
  });

  it("an unknown amount is said as unknown", async () => {
    server.rows = [row("a")];
    await mount();
    expect(inside(byId("approval-consequences")[0])).toContain(t("approvals.consequence.amountUnknown"));
    expect(screen.texts().join(" ")).not.toContain("$0.00");
  });

  it.each([["0.0042", "$0.0042"], ["0.009", "$0.009"], ["0.01", "$0.01"], ["12.5", "$12.50"]])("amount %s is shown as %s", async (amountUsd, shown) => {
    server.rows = [row("a", { amountUsd })];
    await mount();
    expect(screen.texts()).toContain(shown);
    expect(screen.texts()).not.toContain("$0.00");
  });

  it("a question, an unknown type and an expired request offer no choice, so no consequences", async () => {
    server.rows = [row("a", { type: "INPUT" }), row("b", { type: "FUTURE" }), row("c", { status: "EXPIRED" })];
    await mount();
    // The whole text, behind the left-to-right sign that every such line is drawn with (lib/bidi.ts).
    expect(screen.texts()).toContain("‎Request a");
    expect(byId("approval-consequences")).toEqual([]);
  });

  it.each(SUPPORTED_LOCALES)("%s: badge label and consequences are translated", async locale => {
    server.rows = [row("a", { amountUsd: "0.0042" })];
    setLocale(locale, { persist: false });
    await mount();
    const texts = [`${t("dashboard.pendingApprovals")}: 1`, t("approvals.consequence.approve.spend")];
    expect(labels()).toContain(`${t("tab.approvals")}, ${texts[0]}`);
    expect(screen.texts()).toContain(texts[1]);
    setLocale("en", { persist: false });
    if (locale !== "en") expect(texts).not.toContain(t("approvals.consequence.approve.spend"));
  });
});

it("DECISION_QUEUE_V2 off: no badge, no badge request, no consequences; the amount is still right", async () => {
  ui.v2 = false;
  server.rows = [row("a", { amountUsd: "0.0042" })];
  await mount();
  expect(badgeReads()).toEqual([]);
  expect(badge()).toEqual([]);
  expect(byId("queue-badge-dot")).toEqual([]);
  expect(byId("approval-consequences")).toEqual([]);
  expect(labels()).toContain(`${t("approvals.approve")}: Request a`);
  expect(screen.texts()).toContain("$0.0042");
});
