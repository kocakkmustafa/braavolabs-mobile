import { randomUUID } from "node:crypto";
import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MOB-14: a silent automation push to the list, and a pinned control decided from the home card and from the approval
// screen, with EXPO_PUBLIC_EXTERNAL_AUTOMATION on (and once off). Real screens, store, api client and translations; the
// network and the native modules are synthetic. Not a device test.
const ui = vi.hoisted(() => ({ face: true, said: [] as string[], tap: null as string | null, phone: null as unknown, row: null as any, pushed: [] as any[], replaced: [] as any[], path: "/", focused: true, confirms: false, stop: "", asked: [] as string[], blur: new Set<() => void>() }));
vi.mock("expo-video", () => ({ useVideoPlayer: () => ({}), VideoView: "VideoView" }));
vi.mock("expo-file-system", () => ({ Directory: class {}, File: class {}, Paths: {} }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "RefreshControl", "Modal", "ActivityIndicator", "Switch", "Image", "KeyboardAvoidingView"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) }, Alert: { alert: (title: string, _text?: string, buttons?: { style?: string; onPress?: () => void }[]) => { ui.asked.push(title); if (ui.confirms && title !== ui.stop) buttons?.find(b => b.onPress && b.style !== "cancel")?.onPress?.(); } }, NativeModules: {},
  BackHandler: { addEventListener: () => ({ remove: () => {} }) }, StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1, absoluteFill: {} },
  AccessibilityInfo: { announceForAccessibility: (line: string) => { ui.said.push(line); } },
  Animated: { Value: class { setValue() {} interpolate() { return 0; } }, timing: () => ({ start: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => ui.focused, addListener: (name: string, cb: () => void) => {
    if (name !== "blur") return () => {};
    ui.blur.add(cb);
    return () => { ui.blur.delete(cb); };
  } };
  const router = { push: (to: unknown) => { ui.pushed.push(to); }, replace: (to: unknown) => { ui.replaced.push(to); }, back: () => {}, canGoBack: () => true };
  return { useNavigation: () => navigation, useRouter: () => router, usePathname: () => ui.path, useLocalSearchParams: () => ({ id: "ap-1", tap: ui.tap }), Redirect: "Redirect",
    useIsFocused: () => true, useFocusEffect: (cb: () => void) => useEffect(cb, [cb]) };
});
// The Face ID prompt itself is loaded at the call and has no stand-in here.
vi.mock("./useTabApprovalDecision", async original => ({ ...await original<typeof import("./useTabApprovalDecision")>(), verifyOwner: async () => ui.face }));
// The paired phone's proof of who may read the approval has its own tests.
vi.mock("./approvalTarget", async original => ({ ...await original<typeof import("./approvalTarget")>(), APPROVAL_PUSH_DETAIL: true }));
// The switches of the phone's own key, as in a build that has it.
vi.mock("./approvalPhone", async original => ({ ...await original<typeof import("./approvalPhone")>(), PHONE_APPROVAL_SESSIONS: true }));
vi.mock("./trustedDevices", async original => ({ ...await original<typeof import("./trustedDevices")>(), TRUSTED_DEVICES: true }));
vi.mock("./pairingIntake", async original => ({ ...await original<typeof import("./pairingIntake")>(), PAIRING_INTAKE: true }));
vi.mock("./approvalRecipient", async original => ({ ...await original<typeof import("./approvalRecipient")>(), phoneMatches: () => true, readRecipientTarget: async () => ui.row?.status === "PENDING" ? ui.row : null }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => ui.phone }));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("expo-notifications", () => ({ setNotificationHandler: () => {} }));
vi.mock("expo-crypto", () => ({ CryptoDigestAlgorithm: { SHA256: "SHA-256" }, digestStringAsync: async () => "", randomUUID: () => "" }));
vi.mock("expo-device", () => ({ isDevice: false }));
vi.mock("expo-constants", () => ({ default: {} }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("./safeOpenUrl", () => ({ openExternalUrl: async () => {} }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "AnimatedView" }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/Header", () => ({ Header: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/LockStatusControl", () => ({ LockStatusControl: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import DashboardScreen from "../app/(tabs)/index";
import ApprovalsScreen from "../app/(tabs)/approvals";
import ApprovalScreen from "../app/approval/[id]";
import AutomationsScreen from "../app/settings/automations";
import { bindApprovalTap } from "./approvalTarget";
import { externalCopy as c } from "./externalAutomationCopy";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { resolveNotificationRoute } from "./notifications";
import { mountScreen, type Drawn } from "./screenMount";
import { getAuthSessionSnapshot, useAppStore } from "./store";

const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const review = (action: string) => ({ action, approvalId: "ap-1", runId: "run-1", userId: "A", connectionId: "cn-1", targetId: "flow-9", revision: "a".repeat(64) });
const pinned = (action: string) => ({
  id: "ap-1", runId: "run-1", type: "EXTERNAL_CONTROL", status: "PENDING", description: "Control", amountUsd: null,
  createdAt: "2026-01-01T00:00:00Z", metadata: {}, details: { risk: "low", reversible: true }, controlReview: review(action),
});
const health = (id: string, verdict: string) => ({
  connectionId: id, checkedAt: new Date().toISOString(), verdict, lateBySec: verdict === "LATE" ? 60 : 0, query: { error: null },
  lastSuccess: verdict === "NO_SUCCESS" ? null : { at: new Date(Date.now() - 3_600_000).toISOString(), basis: "finished" }, cost: { reportedRuns: 0, unknownRuns: 0 },
});

/** OTO-02: a server that opens a control for a yes. */
let opened: (() => unknown) | null = null;
let row: any, decide: () => unknown, connections: unknown, verdicts: Record<string, string>;
let posts: any[], paths: string[], readable: boolean;
let screen: ReturnType<typeof mountScreen>;
const text = (n: Drawn | string): string => (typeof n === "string" ? n : n.children.map(text).join("|"));
const page = () => screen.all().filter(n => n.type === "Text").map(text);
const sees = (line: string) => page().some(x => x.includes(line));
async function open(Screen: () => React.ReactNode) { screen = mountScreen(() => createElement(Screen as any)); await screen.settle(); }
async function tap(line: string) { screen.press(line); await screen.settle(); }

let session = 0;
beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  vi.stubEnv("EXPO_PUBLIC_EXTERNAL_AUTOMATION", "1");
  setLocale("en", { persist: false });
  // A new sign-in for each test: what is remembered about a decision belongs to one sign-in.
  useAppStore.getState().setAuth(`session-${++session}`, "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  ui.face = true; ui.said = []; ui.pushed = []; ui.replaced = []; ui.path = "/"; ui.focused = true; ui.confirms = false; ui.asked = []; ui.stop = ""; posts = []; paths = [];
  ui.tap = bindApprovalTap("ap-1", getAuthSessionSnapshot());
  ui.phone = { signal: new AbortController().signal };
  Object.defineProperty(ui, "row", { configurable: true, get: () => row });
  row = pinned("PAUSE"); connections = []; verdicts = {}; readable = true; opened = null;
  decide = () => { row = { ...row, status: posts.at(-1).decision, controlReview: undefined }; return reply({ success: true, decision: posts.at(-1).decision }); };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    paths.push(path);
    if (path === "/approvals/ap-1/open") return opened ? opened() : reply({ error: "Not found" }, 404); // an older server has no such way
    if (path === "/approvals/ap-1/decide") { posts.push(JSON.parse(init.body)); return decide(); }
    if (path.startsWith("/approvals/ap-1")) return reply(row);
    if (path.startsWith("/approvals")) return readable ? reply(row.status === (/[?&]status=(\w+)/.exec(path)?.[1] ?? "PENDING") ? [row] : []) : reply({ error: "down" }, 500);
    if (path === "/external-connections") return connections === "down" ? reply({ error: "down" }, 500) : reply(connections);
    const asked = /^\/external-connections\/([^/]+)\/health$/.exec(path)?.[1];
    if (asked) return verdicts[asked] ? reply(health(asked, verdicts[asked]!)) : reply({ error: "down" }, 500);
    if (path === "/dashboard/health") return reply({ activeRuns: 0, pendingApprovals: 1 });
    if (path === "/companies") return reply([{ id: "co-1", name: "Synthetic", status: "ACTIVE" }]);
    return reply({ error: "not part of this test" }, 500);
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("the phone's own key (OTO-02)", () => {
  const granted = "p16_e189dfc2-da00-4475-ba9f-34776bcc77e4";
  let answer: () => unknown;
  let asked: any[];
  beforeEach(() => {
    asked = [];
    answer = () => reply({ approvalId: granted });
    ui.phone = { signal: new AbortController().signal, handle: () => "b".repeat(64), confirmDecision: async () => null };
    const other = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: any, init: any = {}) => {
      if (!String(url).endsWith("/approvals/ap-1/paired/control")) return other(url, init);
      asked.push(JSON.parse(init.body));
      return answer();
    }));
  });
  it.each(["PAUSE", "RESUME"])("%s: asks once, decides nothing, and opens the review", async action => {
    row = pinned(action);
    await open(DashboardScreen as any);
    await tap(c("signOnPhone"));
    expect(asked).toEqual([{}]);
    expect(posts).toEqual([]);
    expect(ui.pushed).toEqual([{ pathname: "/approval/[id]", params: { id: granted, tap: expect.any(String) } }]);
  });
  it("asked from the approval screen, the review takes its place", async () => {
    ui.path = "/approval/ap-1";
    await open(ApprovalScreen as any);
    await tap(c("signOnPhone"));
    expect(ui.pushed).toEqual([]);
    expect(ui.replaced).toEqual([{ pathname: "/approval/[id]", params: { id: granted, tap: expect.any(String) } }]);
  });
  it("opens nothing over another screen", async () => {
    answer = () => { ui.focused = false; return reply({ approvalId: granted }); };
    await open(DashboardScreen as any);
    await tap(c("signOnPhone"));
    expect(asked).toEqual([{}]);
    expect(ui.pushed).toEqual([]);
  });
  it("refused: says so, and the ordinary answer still works", async () => {
    answer = () => reply({ error: "no" }, 404);
    await open(DashboardScreen as any);
    await tap(c("signOnPhone"));
    expect(ui.pushed).toEqual([]);
    expect(sees(c("signUnavailable"))).toBe(true);
    await tap(c("approve"));
    expect(posts).toEqual([{ decision: "APPROVED", controlReview: review("PAUSE") }]);
  });
  it.each(["RETRY", "STOP"])("%s is not offered", async action => {
    row = pinned(action);
    await open(DashboardScreen as any);
    expect(sees(c("approve"))).toBe(true);
    expect(sees(c("signOnPhone"))).toBe(false);
  });
  it("is not offered without a phone that can sign", async () => {
    for (const phone of [null, { signal: new AbortController().signal, handle: () => null }]) {
      ui.phone = phone;
      await open(DashboardScreen as any);
      expect(sees(c("approve"))).toBe(true);
      expect(sees(c("signOnPhone"))).toBe(false);
      screen.unmount();
    }
  });
});

describe("a site question that waits (OTO-02)", () => {
  const granted = "p16_e189dfc2-da00-4475-ba9f-34776bcc77e4";
  let answer: () => unknown, asked: any[];
  const site = (more: object = {}) => ({ id: "ap-1", runId: "run-1", type: "SITE_PERMISSION", status: "PENDING", description: "Site permission", amountUsd: null,
    createdAt: "2026-01-01T00:00:00Z", openEnded: true, expiresAt: null, shown: "s1", metadata: { toolName: "browser.read" }, siteQuestion: { surface: "phone", mine: true, ...more } });
  beforeEach(() => {
    asked = [];
    row = site();
    answer = () => reply({ approvalId: granted });
    ui.phone = { signal: new AbortController().signal, handle: () => "b".repeat(64), confirmDecision: async () => null };
    const other = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: any, init: any = {}) => {
      if (String(url).includes("groupBy=run")) return reply({ groups: [{ runId: "run-1", runTitle: null, approvals: [row] }], nextCursor: null });
      if (!String(url).endsWith("/approvals/ap-1/paired/site")) return other(url, init);
      asked.push([JSON.parse(init.body), init.headers["X-Braavo-Pairing-Handle"]]);
      return answer();
    }));
  });
  it("opens its review with one tap and decides nothing; the card itself has no yes and no field for words", async () => {
    await open(DashboardScreen as any);
    expect(page()).not.toContain(t("approvals.approve"));
    expect(page()).not.toContain(t("approvals.answerQuestion"));
    expect(sees(t("approvals.waiting.other_device"))).toBe(true);
    await tap(c("signOnPhone"));
    expect(asked).toEqual([[{}, "b".repeat(64)]]);
    expect(posts).toEqual([]);
    expect(ui.pushed).toEqual([{ pathname: "/approval/[id]", params: { id: granted, tap: expect.any(String) } }]);
  });
  it("says when the computer does not listen, keeps the question, and can be tapped again", async () => {
    answer = () => reply({ error: "no" }, 404);
    await open(DashboardScreen as any);
    await tap(c("signOnPhone"));
    expect(sees(t("approvals.waiting.site_not_now"))).toBe(true);
    expect(ui.pushed).toEqual([]);
    answer = () => reply({ approvalId: granted });
    await tap(c("signOnPhone"));
    expect(ui.pushed).toHaveLength(1);
  });
  it.each([["asked on a computer", { surface: "desktop" }, "other_device"], ["asked of someone else", { mine: false }, "not_yours"]] as const)(
    "%s: only a no here, with the reason", async (_name, more, why) => {
      row = site(more);
      await open(DashboardScreen as any);
      expect(sees(c("signOnPhone"))).toBe(false);
      expect(sees(t(`approvals.waiting.${why}`))).toBe(true);
      expect(page()).not.toContain(t("approvals.approve"));
      expect(page()).toContain(t("dashboard.deny"));
    });
  it("takes only an id of a signed review, and offers nothing without a phone that can sign", async () => {
    answer = () => reply({ approvalId: "ap-2" });
    await open(DashboardScreen as any);
    await tap(c("signOnPhone"));
    expect(ui.pushed).toEqual([]);
    screen.unmount();
    ui.phone = null;
    await open(DashboardScreen as any);
    expect(sees(c("signOnPhone"))).toBe(false);
  });
  it.each([["home", DashboardScreen, "dashboard.deny"], ["the Approvals tab", ApprovalsScreen, "approvals.deny"]] as const)(
    "on the phone that asked, with its five minutes over (%s): says that the password is needed again, leads there, and a no stays", async (_name, Screen, deny) => {
      ui.phone = null;
      await open(Screen as any);
      expect(sees(t("approvals.waiting.phone_password"))).toBe(true);
      expect(sees(t("approvals.waiting.other_device"))).toBe(false);
      expect(page()).not.toContain(t("approvals.approve"));
      expect(page()).toContain(t(deny));
      await tap(t("orderedReviews.openSettings"));
      expect(ui.pushed).toEqual(["/settings"]);
      expect(posts).toEqual([]);
    });
  it.each([["home", DashboardScreen], ["the Approvals tab", ApprovalsScreen]] as const)(
    "a card from before the server marked it (%s): the answer to the Yes says what the card then says", async (_name, Screen) => {
      ui.phone = null;
      const { siteQuestion: _mark, ...unmarked } = site() as any;
      row = { ...unmarked, details: { risk: "low", reversible: true } };
      opened = () => reply({ card: site(), shown: "s1", changed: false, window: null, blocked: "other_device" });
      ui.confirms = true;
      await open(Screen as any);
      await tap(t("approvals.approve"));
      expect(posts).toEqual([]);
      expect(sees(t("approvals.waiting.phone_password"))).toBe(true);
      expect(ui.said).toEqual([t("approvals.waiting.phone_password")]);
      expect(page()).not.toContain(t("approvals.approve"));
    });
  it.each([["home", DashboardScreen], ["the Approvals tab", ApprovalsScreen]] as const)("has its own title, not the server's words (%s)", async (_name, Screen) => {
    setLocale("de", { persist: false });
    await open(Screen as any);
    expect(sees(t("approvals.siteTitle"))).toBe(true);
    expect(page()).not.toContain("Site permission");
    // Drawn as the app's own words, not as a text from somewhere else.
    const heading = screen.all().find(n => n.type === "Text" && text(n).includes(t("approvals.siteTitle")))!;
    expect([heading.props.style].flat(2).map((s: any) => s?.writingDirection).filter(Boolean).at(-1)).toBe("ltr");
  });
  it("says nothing of a password for a question of another device or person", async () => {
    ui.phone = null;
    for (const more of [{ surface: "desktop" }, { mine: false }]) {
      row = site(more);
      await open(DashboardScreen as any);
      expect(sees(t("approvals.waiting.phone_password"))).toBe(false);
      expect(page()).not.toContain(t("orderedReviews.openSettings"));
      screen.unmount();
    }
  });
  it("from a notification: the approval screen has neither sign nor no for it, so the list opens, which has both", async () => {
    await open(ApprovalScreen as any);
    expect(ui.replaced).toEqual(["/(tabs)/approvals"]);
    screen.unmount();
    await open(ApprovalsScreen as any);
    expect(sees(c("signOnPhone"))).toBe(true);
    expect(page()).toContain(t("approvals.deny"));
  });
  it("from a notification, when the server gives no proof for the ordinary card (it does so for signed reviews only): the list, not a dead sentence", async () => {
    row = null;
    await open(ApprovalScreen as any);
    expect(ui.replaced).toEqual(["/(tabs)/approvals"]);
    expect(sees(t("common.linkFailed"))).toBe(false);
  });
});

describe.each([["home", DashboardScreen, "dashboard.deny"], ["the Approvals tab", ApprovalsScreen, "approvals.deny"]] as const)("new AI requests blocked: %s", (_name, Screen, deny) => {
  beforeEach(() => {
    useAppStore.setState({ offlineMode: true });
    // The person confirms the action itself. The question about the setting stays without a yes.
    ui.confirms = true; ui.stop = t("offline.cloudRunTitle");
    row = { id: "ap-1", runId: "run-1", type: "SPEND", status: "PENDING", description: "Synthetic spend", amountUsd: 2, createdAt: "2026-01-01T00:00:00Z",
      metadata: {}, details: { risk: "low", reversible: true } };
    const other = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: any, init: any = {}) => String(url).includes("groupBy=run")
      ? reply({ groups: row.status === "PENDING" ? [{ runId: "run-1", runTitle: null, approvals: [row] }] : [], nextCursor: null }) : other(url, init)));
  });
  afterEach(() => { useAppStore.setState({ offlineMode: false }); });
  it("a no goes out at once, without the question", async () => {
    await open(Screen as any);
    await tap(t(deny));
    expect(ui.asked).toHaveLength(1);
    expect(ui.asked).not.toContain(ui.stop);
    expect(posts).toEqual([{ decision: "REJECTED" }]);
  });
  it("a yes is asked about first; without a yes there nothing is sent", async () => {
    await open(Screen as any);
    await tap(t("approvals.approve"));
    expect(ui.asked).toContain(ui.stop);
    expect(posts).toEqual([]);
  });
});

describe.each([["home card", DashboardScreen], ["approval screen", ApprovalScreen]] as const)("%s", (_name, Screen) => {
  it.each([["PAUSE", "pause"], ["RESUME", "resume"], ["RETRY", "retry"]] as const)("%s is approved once with the server's review", async (action, title) => {
    row = pinned(action);
    verdicts = { "cn-1": "LATE" };
    await open(Screen as any);
    expect(sees(c(title))).toBe(true);
    expect(sees(c("LATE"))).toBe(true);
    await tap(c("approve"));
    expect(posts).toEqual([{ decision: "APPROVED", controlReview: review(action) }]);
    expect(ui.said).toEqual([c("approved")]);
    // The card is gone from the home screen; the approval screen says what became of it.
    expect(page()).not.toContain(c("approve"));
    if (Screen === ApprovalScreen) expect(sees(c("approved"))).toBe(true);
  });

  it("shows the whole name of what is approved, however long, above the button", async () => {
    const targetId = `flow-${"9".repeat(55)}`;
    row = pinned("PAUSE");
    row.controlReview = { ...row.controlReview, targetId };
    await open(Screen as any);
    const drawn = screen!.all().filter(n => n.type === "Text" && [n.props.children].flat(5).includes(targetId));
    expect(drawn).toHaveLength(1);
    expect(drawn[0]!.props.numberOfLines).toBeUndefined();
    await tap(c("approve"));
    expect(posts).toEqual([{ decision: "APPROVED", controlReview: { ...review("PAUSE"), targetId } }]);
  });

  it("STOP asks for a reason first, says so, and sends it", async () => {
    row = pinned("STOP");
    await open(Screen as any);
    await tap(c("approve"));
    expect(posts).toEqual([]);
    expect(sees(c("reasonNeeded"))).toBe(true);
    expect(ui.said).toEqual([c("reasonNeeded")]);
    screen.all().find(n => n.type === "TextInput")!.props.onChangeText("Wrong customer list");
    await screen.settle();
    await tap(c("approve"));
    expect(posts).toEqual([{ decision: "APPROVED", controlReview: review("STOP"), reason: "Wrong customer list" }]);
  });

  it("OTO-02: opened first; the review and the window of the opening are sent", async () => {
    const [shown, windowText] = [randomUUID(), randomUUID()];
    row = { ...pinned("PAUSE"), openEnded: true, shown };
    opened = () => reply({ card: row, shown, changed: false, window: windowText });
    await open(Screen as any);
    await tap(c("approve"));
    expect(posts).toEqual([{ decision: "APPROVED", controlReview: review("PAUSE"), window: windowText }]);
  });

  it("OTO-02: left while it was opened: no owner check over another screen, nothing sent, and it says so", async () => {
    row = { ...pinned("PAUSE"), openEnded: true, shown: randomUUID() };
    opened = () => { ui.focused = false; return reply({ card: row, shown: row.shown, changed: false, window: randomUUID() }); };
    await open(Screen as any);
    await tap(c("approve"));
    expect(posts).toEqual([]);
    ui.focused = true;
    expect(sees(t("approvals.waiting.openAgain"))).toBe(true);
    expect(sees(c("approve"))).toBe(true);
  });

  it("OTO-02: only a no is possible: said, no Approve, and the no goes out", async () => {
    row = { ...pinned("PAUSE"), openEnded: true, shown: randomUUID() };
    opened = () => reply({ card: row, shown: row.shown, changed: false, window: null, blocked: "not_yours" });
    await open(Screen as any);
    await tap(c("approve"));
    expect(posts).toEqual([]);
    expect(sees(t("approvals.waiting.not_yours"))).toBe(true);
    expect(sees(c("approve"))).toBe(false);
    await tap(c("reject"));
    expect(posts).toEqual([{ decision: "REJECTED" }]);
  });

  it("OTO-02: a card read again offers its yes again, and the yes opens it anew", async () => {
    row = { ...pinned("PAUSE"), openEnded: true, shown: randomUUID() };
    opened = () => reply({ card: row, shown: row.shown, changed: false, window: null, blocked: "connection_changed" });
    await open(Screen as any);
    await tap(c("approve"));
    expect(sees(c("approve"))).toBe(false);
    screen.unmount();
    row = { ...row };
    const windowText = randomUUID();
    opened = () => reply({ card: row, shown: row.shown, changed: false, window: windowText });
    await open(Screen as any);
    expect(sees(t("approvals.waiting.connection_changed"))).toBe(false);
    await tap(c("approve"));
    expect(posts).toEqual([{ decision: "APPROVED", controlReview: review("PAUSE"), window: windowText }]);
  });

  it("OTO-02: refused as changed and decided at the second opening: nothing was sent, so it is not called unclear", async () => {
    row = { ...pinned("PAUSE"), openEnded: true, shown: randomUUID() };
    let times = 0;
    opened = () => times++ ? reply({ error: "Approval already decided" }, 409) : reply({ card: row, shown: row.shown, changed: false, window: randomUUID() });
    decide = () => reply({ error: "x", code: "APPROVAL_CHANGED" }, 409);
    await open(Screen as any);
    await tap(c("approve"));
    expect([posts.length, times]).toEqual([1, 2]);
    expect(sees(c("uncertain"))).toBe(false);
    expect(ui.said).toEqual([t("approvals.decideFailed")]);
  });

  it("OTO-02: no room in the budget: still open, not called refused", async () => {
    row = { ...pinned("RESUME"), openEnded: true, shown: randomUUID() };
    opened = () => reply({ card: row, shown: row.shown, changed: false, window: randomUUID() });
    decide = () => reply({ error: "x", code: "RUN_BUDGET_NO_ROOM" }, 409);
    await open(Screen as any);
    await tap(c("approve"));
    expect(posts).toHaveLength(1);
    expect(sees(t("approvals.waiting.noRoom"))).toBe(true);
    expect(sees(c("approve"))).toBe(true);
  });

  it("a reject carries no review", async () => {
    await open(Screen as any);
    await tap(c("reject"));
    expect(posts).toEqual([{ decision: "REJECTED" }]);
  });

  it("new AI requests blocked: a reject goes out at once, an approval stays on the phone and says why", async () => {
    useAppStore.setState({ offlineMode: true });
    try {
      await open(Screen as any);
      await tap(c("approve"));
      expect(posts).toEqual([]);
      expect(paths.some(path => path.endsWith("/open"))).toBe(false);
      expect(sees(t("chat.errOfflineBlocked"))).toBe(true);
      await tap(c("reject"));
      expect(posts).toEqual([{ decision: "REJECTED" }]);
      expect(ui.asked).toEqual([]);
    } finally { useAppStore.setState({ offlineMode: false }); }
  });

  it("no Face ID, no decision, and the written reason stays when the card is drawn again", async () => {
    row = pinned("STOP");
    ui.face = false;
    await open(Screen as any);
    screen.all().find(n => n.type === "TextInput")!.props.onChangeText("Wrong customer list");
    await screen.settle();
    await tap(c("approve"));
    expect(posts).toEqual([]);
    expect(sees(t("approvals.decideFailed"))).toBe(true);
    screen.unmount();
    await open(Screen as any);
    expect(screen.all().find(n => n.type === "TextInput")!.props.value).toBe("Wrong customer list");
  });

  it("an unclear answer stays unclear on a redrawn card; looking again sends nothing", async () => {
    decide = () => { throw new TypeError("Network request failed"); };
    await open(Screen as any);
    await tap(c("approve"));
    expect(posts).toHaveLength(1);
    expect(sees(c("uncertain"))).toBe(true);
    screen.unmount();
    await open(Screen as any);
    expect(sees(c("uncertain"))).toBe(true);
    expect(page()).not.toContain(c("approve"));
    await tap(c("check"));
    expect(posts).toHaveLength(1);
    // The server still shows it waiting: the person may decide again.
    expect(sees(c("approve"))).toBe(true);
  });

  it("recorded, but neither the reply nor the look came through: the card stays and can be checked", async () => {
    decide = () => { row = { ...row, status: "APPROVED", controlReview: undefined }; readable = false; throw new TypeError("Network request failed"); };
    await open(Screen as any);
    await tap(c("approve"));
    expect(sees(c("uncertain"))).toBe(true);
    expect(page()).toContain(c("check"));
    readable = true;
    await tap(c("check"));
    expect(posts).toHaveLength(1);
    expect(ui.said.at(-1)).toBe(c("approved"));
  });

  it("a card redrawn while the decision is on its way offers no second one", async () => {
    let answer!: (value: unknown) => void;
    decide = () => new Promise(done => { answer = done; });
    await open(Screen as any);
    await tap(c("approve"));
    screen.unmount();
    await open(Screen as any);
    expect(sees(c("sending"))).toBe(true);
    await tap(c("reject")).catch(() => { /* the button is switched off */ });
    expect(posts).toHaveLength(1);
    row = { ...row, status: "APPROVED", controlReview: undefined };
    answer(reply({ success: true, decision: "APPROVED" }));
    await screen.settle();
    expect(ui.said).toEqual([c("approved")]);
  });

  it.each([[409, "refused"], [403, "refused"], [409, "expired"]] as const)("a %s that decides nothing says so (%s) and is no loop", async (status, said) => {
    decide = () => reply({ error: said === "expired" ? "Approval expired" : "Fresh n8n approval required" }, status);
    await open(Screen as any);
    await tap(c("approve"));
    expect(sees(c(said))).toBe(true);
    expect(sees(c("uncertain"))).toBe(false);
    expect(ui.said).toEqual([c(said)]);
    if (said === "refused") expect(page()).toContain(c("approve"));
    else expect(page()).not.toContain(c("approve"));
  });

  it("a definite no stays on a redrawn card, which can be used again", async () => {
    decide = () => reply({ error: "no" }, 403);
    await open(Screen as any);
    await tap(c("approve"));
    expect(sees(c("refused"))).toBe(true);
    screen.unmount();
    await open(Screen as any);
    expect(sees(c("refused"))).toBe(true);
    decide = () => { row = { ...row, status: "APPROVED", controlReview: undefined }; return reply({ success: true, decision: "APPROVED" }); };
    await tap(c("approve"));
    expect(posts).toHaveLength(2);
    expect(ui.said.at(-1)).toBe(c("approved"));
  });

  it("switch OFF: the generic card, no health read", async () => {
    vi.stubEnv("EXPO_PUBLIC_EXTERNAL_AUTOMATION", "0");
    await open(Screen as any);
    expect(sees(c("pause"))).toBe(false);
    expect(paths.filter(p => p.startsWith("/external-connections"))).toEqual([]);
  });
});

describe.each([["home", DashboardScreen], ["the Approvals tab", ApprovalsScreen], ["the approval screen", ApprovalScreen]] as const)("an unknown answer whose card the list does not bring any more: %s", (_name, Screen) => {
  beforeEach(() => {
    row.description = "Pause the night sync";
    const other = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: any, init: any = {}) => String(url).includes("groupBy=run")
      ? readable ? reply({ groups: row.status === "PENDING" ? [{ runId: "run-1", runTitle: null, approvals: [row] }] : [], nextCursor: null }) : reply({ error: "down" }, 500)
      : other(url, init)));
    // The server took it, but neither its answer nor the look at it came through.
    decide = () => { row = { ...row, status: "APPROVED", controlReview: undefined }; readable = false; throw new TypeError("Network request failed"); };
  });
  /** The app was put away and is back: the screen reads everything again. */
  const back = async () => { screen.unmount(); readable = true; await open(Screen as any); };

  it("stays with its button, says what became of it, and goes when the person leaves", async () => {
    await open(Screen as any);
    await tap(c("approve"));
    await back();
    expect(sees(c("uncertain"))).toBe(true);
    expect(sees("flow-9")).toBe(true);
    expect(sees("Pause the night sync")).toBe(true);
    expect(sees(t("approvals.emptyPendingTitle"))).toBe(false);
    expect(page()).not.toContain(c("approve"));
    await tap(c("check"));
    expect(posts).toHaveLength(1);
    expect(sees(c("approved"))).toBe(true);
    expect(page()).not.toContain(c("check"));
    expect(ui.said.at(-1)).toBe(c("approved"));
    [...ui.blur].forEach(cb => cb());
    await screen.settle();
    expect(sees("flow-9")).toBe(false);
  });

  it("not known yet when the person leaves: it is still there afterwards", async () => {
    await open(Screen as any);
    await tap(c("approve"));
    await back();
    readable = false;
    await tap(c("check"));
    [...ui.blur].forEach(cb => cb());
    await back();
    expect(page()).toContain(c("check"));
  });

  it("not recorded after all: the ordinary card is back, once, and can be decided", async () => {
    await open(Screen as any);
    await tap(c("approve"));
    await back();
    row = pinned("PAUSE");
    await tap(c("check"));
    await screen.settle();
    expect(page().filter(line => line === c("approve"))).toHaveLength(1);
    expect(sees(c("uncertain"))).toBe(false);
    expect(posts).toHaveLength(1);
    // Decided by somebody else later: nothing of it is left to decide here.
    row = { ...row, status: "REJECTED", controlReview: undefined };
    await back();
    expect(page()).not.toContain(c("approve"));
    expect(sees("flow-9")).toBe(false);
  });

  it("a card the list still brings is drawn once", async () => {
    decide = () => { readable = false; throw new TypeError("Network request failed"); };
    await open(Screen as any);
    await tap(c("approve"));
    await back();
    expect(page().filter(line => line === c("check"))).toHaveLength(1);
  });

  it("the next person signed in here sees nothing of it", async () => {
    await open(Screen as any);
    await tap(c("approve"));
    screen.unmount();
    useAppStore.getState().setAuth("session-other", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    await back();
    expect(page()).not.toContain(c("check"));
    expect(sees("flow-9")).toBe(false);
  });
});

describe("list of automations", () => {
  const conn = (id: string, extra: object = {}) => ({ id, label: `Flow ${id}`, platform: "N8N", enabled: true, status: "ACTIVE", ...extra });

  it("the push opens it; trouble stands first, paused last, unknown is not OK", async () => {
    const push = { kind: "risk", stopType: "automation_silent" };
    expect(resolveNotificationRoute(push)).toBe("/settings/automations");
    expect(resolveNotificationRoute({ kind: "risk" })).toBe("/risks");
    connections = [conn("off", { enabled: false }), conn("fine"), conn("unread"), conn("never"), conn("late")];
    verdicts = { fine: "OK", never: "NO_SUCCESS", late: "LATE", off: "OK" };
    await open(AutomationsScreen);
    expect(page().filter(x => x.startsWith("Flow "))).toEqual(["Flow late", "Flow never", "Flow unread", "Flow fine", "Flow off"]);
    for (const key of ["LATE", "NO_SUCCESS", "UNKNOWN", "OK"] as const) expect(page().filter(x => x === c(key))).toHaveLength(1);
    expect(sees(c("paused"))).toBe(true);
    expect(paths).not.toContain("/external-connections/off/health");
  });

  it("nothing connected, and a failed read with a way back", async () => {
    await open(AutomationsScreen);
    expect(sees(c("empty"))).toBe(true);
    screen.unmount();
    connections = "down";
    await open(AutomationsScreen);
    expect(sees(c("loadFailed"))).toBe(true);
    expect(sees(c("empty"))).toBe(false);
    connections = [conn("late")]; verdicts = { late: "LATE" };
    await tap(t("common.retry"));
    expect(sees("Flow late")).toBe(true);
  });

  it("one row that cannot be read refuses the list, never a shorter one", async () => {
    connections = [conn("late"), { id: "x" }];
    await open(AutomationsScreen);
    expect(sees(c("loadFailed"))).toBe(true);
    expect(sees("Flow late")).toBe(false);
  });

  it("switch OFF: the screen leaves, the push goes where it went", async () => {
    vi.stubEnv("EXPO_PUBLIC_EXTERNAL_AUTOMATION", "0");
    await open(AutomationsScreen);
    expect(screen.all().map(n => n.type)).toEqual(["Redirect"]);
    expect(paths).toEqual([]);
    expect(resolveNotificationRoute({ kind: "risk", stopType: "automation_silent" })).toBe("/risks");
  });

  it("every language names the state and carries the date", () => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      expect(c("lastSuccess")).toContain("{date}");
      expect(new Set([c("pause"), c("resume"), c("retry"), c("stop")]).size).toBe(4);
    }
  });
});
