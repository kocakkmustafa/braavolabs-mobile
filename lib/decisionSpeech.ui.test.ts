import { createElement, useEffect } from "react";
import Module from "node:module";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// SEAL-2: Approve and Deny say to a screen reader what they will do and what they did: on the list, on the home card and on
// the screen a notification opens. Real screens, cards, translations, store, api client and decision path; the network, the
// paired review and the native modules are synthetic. Not a device test.
const ui = vi.hoisted(() => ({
  signed: "p16_e189dfc2-da00-4475-ba9f-34776bcc77e4", os: "ios", said: [] as string[], tap: null as string | null,
  phone: null as unknown, review: null as unknown, alert: vi.fn(), verify: vi.fn(),
}));
vi.mock("expo-video", () => ({ useVideoPlayer: () => ({}), VideoView: "VideoView" }));
vi.mock("expo-file-system", () => ({ Directory: class {}, File: class {}, Paths: {} }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "RefreshControl", "Modal", "ActivityIndicator", "Switch", "Image"].map(n => [n, n])),
  Platform: { get OS() { return ui.os; }, Version: 34, select: (o: any) => o[ui.os] }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) }, Alert: { alert: ui.alert }, NativeModules: {},
  BackHandler: { addEventListener: () => ({ remove: () => {} }) }, KeyboardAvoidingView: "KeyboardAvoidingView", StyleSheet: { create: (s: any) => s },
  AccessibilityInfo: { announceForAccessibility: (line: string) => { ui.said.push(line); } },
  Animated: { Value: class { setValue() {} interpolate() { return 0; } }, timing: () => ({ start: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: () => {}, replace: () => {} };
  return { useNavigation: () => navigation, useRouter: () => router, usePathname: () => "/", Redirect: "Redirect",
    useLocalSearchParams: () => ({ id: ui.signed, tap: ui.tap }), useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
vi.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: async () => "", randomUUID: () => "" }));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
// The decision path loads the owner check with require(), which vi.mock does not reach.
const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const load = loader._load;
beforeAll(() => { loader._load = (name, ...rest) => name === "expo-local-authentication" ? { authenticateAsync: ui.verify } : load(name, ...rest); });
afterAll(() => { loader._load = load; });
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("./safeOpenUrl", () => ({ openExternalUrl: async () => {} }));
// Neighbours with no part in this path.
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => ui.phone }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "AnimatedView" }));
vi.mock("../components/OrderedReviews", () => ({ OrderedReviewsNotice: () => null }));
vi.mock("../components/SegmentedTabs", () => ({ SegmentedTabs: () => null }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/Header", () => ({ Header: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/LockStatusControl", () => ({ LockStatusControl: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("./approvalTarget", async original => ({ ...await original<typeof import("./approvalTarget")>(), APPROVAL_PUSH_DETAIL: true }));
vi.mock("./approvalRecipient", async original => ({ ...await original<typeof import("./approvalRecipient")>(), phoneMatches: () => true }));
vi.mock("./pairedReview", async original => ({ ...await original<typeof import("./pairedReview")>(), readPairedChange: async () => ui.review }));

import HomeScreen from "../app/(tabs)/index";
import ListScreen from "../app/(tabs)/approvals";
import SignedScreen from "../app/approval/[id]";
import { bindApprovalTap } from "./approvalTarget";
import { decisionHintCopy } from "./decisionHintCopy";
import { decisionHint, decisionSaid } from "./decisionSpeech";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { mountScreen, type Drawn } from "./screenMount";
import { getAuthSessionSnapshot, useAppStore } from "./store";

const row = (type: string, extra: Record<string, unknown> = {}) => ({
  id: "ask1", runId: "run-1", type, status: "PENDING", description: "Send the letter", amountUsd: null, createdAt: "2026-01-01T00:00:00Z",
  metadata: {}, details: { risk: "low", permissions: null, dataTransfer: null, reversible: true }, ...extra,
});
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
let card: ReturnType<typeof row>, cards: [] | null, answer: (decision: string) => unknown, screen: ReturnType<typeof mountScreen>, session = 0;
const inside = (n: Drawn | string): string => (typeof n === "string" ? n : n.children.map(inside).join(""));
const button = (label: string) => screen.all().find(n => n.type === "Pressable" && inside(n) === label);
const hint = (label: string) => button(label)?.props.accessibilityHint;
const tap = async (label: string) => { button(label)!.props.onPress(); await screen.settle(); };
const open = async (Screen: () => React.ReactNode) => { screen = mountScreen(() => createElement(Screen as any)); await screen.settle(); };
const live = () => screen.all().filter(n => n.props.accessibilityLiveRegion).map(inside);
const confirm = async () => { ui.alert.mock.calls.at(-1)![2].find((b: any) => b.style !== "cancel").onPress(); await screen.settle(); };
// What was decided is remembered for one sign-in.
const signIn = () => { useAppStore.getState().setAuth(`session-${++session}`, "tenant-A", { id: "A", email: "a@example.invalid", name: "A" }); ui.said = []; };

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  ui.os = "ios"; ui.phone = null; ui.review = null;
  ui.alert.mockReset(); ui.verify.mockReset().mockResolvedValue({ success: true });
  signIn();
  card = row("SPEND");
  cards = null;
  answer = decision => reply({ success: true, decision });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    if (path.startsWith("/approvals?") && !path.includes("status=REJECTED") && !path.includes("status=APPROVED")) return reply(path.includes("groupBy=run")
      ? { groups: [{ runId: card.runId, runTitle: "Letters", approvals: [card] }].slice(0, cards ? 0 : 1), nextCursor: null } : cards ?? [card]);
    if (path.endsWith("/open")) return reply({ error: "Not found" }, 404); // an older server
    if (path.endsWith("/decide")) return answer(JSON.parse(init.body).decision);
    if (path === "/dashboard/health") return reply({ activeRuns: 0, pendingApprovals: 1 });
    if (path.startsWith("/runs?")) return reply({ runs: [], nextCursor: null });
    if (path.startsWith("/approvals")) return reply([]);
    return reply({ error: "not part of this test" }, 500);
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

const CARDS = [["the list", ListScreen, "approvals.deny"], ["the home card", HomeScreen, "dashboard.deny"]] as const;
const KINDS = [
  ["SPEND", "approvals.consequence.approve.spend", "approvals.consequence.reject.cancel"],
  ["HANDOFF", "approvals.consequence.approve.handoff", "approvals.consequence.reject.handoff"],
  ["SANDBOX_ESCAPE", "approvals.consequence.approve.resume", "approvals.consequence.reject.sandbox"],
  ["EXTERNAL_CONTROL", "approvals.consequence.approve.external", "approvals.consequence.reject.cancel"],
] as const;

describe.each(["ios", "android"])("%s", os => {
  beforeEach(() => { ui.os = os; });

  describe.each(CARDS)("%s", (_name, Screen, deny) => {
    it.each(SUPPORTED_LOCALES)("%s: says before what each answer does, and after what was recorded", async locale => {
      setLocale(locale, { persist: false });
      for (const [label, effect, word] of [["approvals.approve", "approvals.consequence.approve.spend", "status.approved"], [deny, "approvals.consequence.reject.cancel", "status.rejected"]] as const) {
        signIn();
        await open(Screen);
        expect(hint(t(label))).toBe(t(effect));
        await tap(t(label));
        expect(ui.said).toEqual([]);
        await confirm();
        expect(ui.said).toEqual([`${t(word)}. ${t(effect)}`]);
        screen.unmount();
      }
    });
    it.each(KINDS)("%s: each answer names its own effect", async (type, yes, no) => {
      card = type === "SANDBOX_ESCAPE" ? row(type, { details: { risk: "low", dataTransferStructured: { kind: "sandbox_escape", target: "/tmp/x" } } }) : row(type);
      await open(Screen);
      // The home card sends a request to leave the sandbox to its full text first: no Approve there.
      if (Screen === HomeScreen && type === "SANDBOX_ESCAPE") expect(button(t("approvals.approve"))).toBeUndefined();
      else expect(hint(t("approvals.approve"))).toBe(t(yes));
      expect(hint(t(deny))).toBe(t(no));
    });
    it("an outside program and a site question: a no does not speak of a cancelled run", async () => {
      card = row("OUTSIDE_ASK", { outsideAsk: { program: "Orders", platform: "N8N", text: "Send?" } });
      await open(Screen);
      expect(hint(t(deny))).toBe(t("approvals.outside.no"));
      screen.unmount();
      card = row("SITE_PERMISSION", { siteQuestion: { surface: "phone", mine: true } });
      await open(Screen);
      expect(button(t("approvals.approve"))).toBeUndefined();
      expect(hint(t(deny))).toBe(decisionHintCopy("siteNo"));
      await tap(t(deny));
      await confirm();
      expect(ui.said).toEqual([`${t("status.rejected")}. ${decisionHintCopy("siteNo")}`]);
    });
    it.each(["here", "in another account"])("the list is read again before the answer comes, the person is %s", async where => {
      let release = () => {};
      const held = new Promise<void>(done => { release = done; });
      answer = async decision => { await held; return reply({ success: true, decision }); };
      await open(Screen);
      await tap(t(deny));
      ui.alert.mock.calls.at(-1)![2].find((b: any) => b.style !== "cancel").onPress();
      await screen.settle();
      cards = [];
      const refresh = screen.all().map(n => n.props.refreshControl?.props.onRefresh ?? n.props.onRefresh).find(Boolean);
      expect(refresh).toBeTypeOf("function");
      refresh();
      await screen.settle();
      expect(button(t(deny))).toBeUndefined();
      expect(ui.said).toEqual([]);
      if (where !== "here") signIn();
      release();
      await screen.settle();
      expect(ui.said).toEqual(where === "here" ? [`${t("status.rejected")}. ${t("approvals.consequence.reject.cancel")}`] : []);
    });
    it("a refusal and a takeover that did not start are never read out as approved", async () => {
      card = row("HANDOFF");
      answer = () => reply({ error: "No" }, 500);
      await open(Screen);
      await tap(t("approvals.approve"));
      await confirm();
      expect(ui.said).toEqual([]);
      answer = decision => reply({ success: true, decision, claimFailed: true, error: "worker offline" });
      await tap(t("approvals.approve"));
      await confirm();
      expect(ui.said).toEqual([]);
      expect(ui.alert.mock.calls.at(-1)![0]).toBe(t("common.error"));
    });
  });

  it("the list: a question that came cut has only its Deny, and it says that the run ends", async () => {
    card = row("INPUT", { descriptionCut: true });
    await open(ListScreen);
    expect(hint(t("approvals.deny"))).toBe(t("approvals.consequence.reject.cancel"));
  });

  describe("the screen a notification opens", () => {
    let decide: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      decide = vi.fn(async (_choice: string, eligible: () => boolean) => eligible());
      ui.phone = { signal: new AbortController().signal, handle: () => null, active: () => true, enrolled: () => true, confirmDecision: vi.fn() };
      ui.review = { text: "review", binding: "pin", expiresAtMs: Date.now() + 60_000, decide, execution: null };
    });
    const show = async () => { ui.tap = bindApprovalTap(ui.signed, getAuthSessionSnapshot()); await open(SignedScreen); };

    it.each(SUPPORTED_LOCALES)("%s: says before what each answer does, and after what was recorded, once", async locale => {
      setLocale(locale, { persist: false });
      for (const [label, word] of [["approvals.approve", "status.approved"], ["approvals.reject", "status.rejected"]] as const) {
        signIn();
        await show();
        expect(hint(t("approvals.approve"))).toBe(t("pair.reviewOnly"));
        expect(hint(t("approvals.reject"))).toBe(decisionHintCopy("signedNo"));
        expect(ui.said).toEqual([]);
        await tap(t(label));
        expect(ui.said.at(-1)).toBe(t(word));
        expect(ui.said.filter(line => line === t(word))).toHaveLength(1);
        // Said by us on both systems, so it is no live region besides.
        expect(live()).not.toContain(t(word));
        screen.unmount();
      }
    });
    it("a site: Approve says which site, as on the page", async () => {
      ui.review = { ...ui.review as object, site: { origin: "https://example.org", duration: "task" } };
      await show();
      expect(hint(t("approvals.approve"))).toContain("https://example.org");
      expect(screen.texts()).toContain(hint(t("approvals.approve")));
    });
    it("a pause signed here: Reject says that the waiting run ends, as the server does", async () => {
      ui.review = { ...ui.review as object, control: { action: "PAUSE", targetId: "flow-9" } };
      await show();
      expect(hint(t("approvals.approve"))).toContain("flow-9");
      expect(hint(t("approvals.reject"))).toBe(t("approvals.consequence.reject.cancel"));
    });
    it("a review that does not open says so", async () => {
      ui.review = null;
      await show();
      expect(ui.said).toEqual([t("common.linkFailed")]);
    });
    it("nothing was sent: that is said, and never Approved", async () => {
      decide.mockResolvedValue(false);
      await show();
      await tap(t("approvals.approve"));
      expect(ui.said).toContain(t("approvals.waiting.notSent"));
      expect(ui.said).not.toContain(t("status.approved"));
    });
  });
});

it("a card that does not say its kind promises nothing after", () => {
  const unknown = { type: undefined, amountUsd: null } as unknown as Parameters<typeof decisionHint>[0];
  expect([undefined, t("approvals.consequence.unknown")]).toContain(decisionHint(unknown, "APPROVED"));
  expect(decisionSaid(unknown, "APPROVED")).toBe(t("status.approved"));
});
it("every language has its own two sentences", () => {
  for (const key of ["signedNo", "siteNo"] as const) {
    expect(new Set(SUPPORTED_LOCALES.map(locale => { setLocale(locale, { persist: false }); return decisionHintCopy(key); })).size).toBe(SUPPORTED_LOCALES.length);
  }
});
