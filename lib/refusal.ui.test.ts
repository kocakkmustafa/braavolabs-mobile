import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real run screen and list of risks with the real api client, store and texts. The server is synthetic: one that sends
// `errorReason` and `noteReason`, an older one that sends neither, a later one with a code this app does not know. Not a
// device test: it proves nothing about how the words look.
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator", "RefreshControl"].map(n => [n, n])),
  Animated: { Value: class { interpolate() { return this; } }, timing: () => ({ start: () => {} }), parallel: () => ({ start: () => {} }) },
  Easing: { out: () => () => 0, cubic: () => 0 },
  Platform: { OS: "ios", select: (o: any) => o.ios }, Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { announceForAccessibility: () => {}, isScreenReaderEnabled: async () => false, addEventListener: () => ({ remove: () => {} }) },
  I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  Alert: { alert: () => {} }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => true, addListener: () => () => {} };
  const router = { push: () => {}, replace: () => {}, back: () => {} };
  return { router, useNavigation: () => navigation, useRouter: () => router, useLocalSearchParams: () => ({ id: "run-1" }), useFocusEffect: (fn: any) => useEffect(fn, [fn]) };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("expo-crypto", () => ({ digest: async () => new ArrayBuffer(32), CryptoDigestAlgorithm: { SHA256: "SHA-256" } }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useFocusPoll", () => ({ useFocusPoll: (load: () => Promise<void>) => { useEffect(() => { void load(); }, [load]); return { lastUpdated: null }; } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("./useRevealAboveKeyboard", () => ({ useRevealAboveKeyboard: () => ({ scroll: {}, section: {} }) }));
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "View" }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
// Neighbours with no part in the words of a refusal.
vi.mock("../components/BrandMascot", () => ({ BrandMascot: () => null }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => null }));
vi.mock("../components/ReportOutput", () => ({ ReportOutputRow: () => null }));
vi.mock("../components/RunChat", () => ({ RunChat: () => null }));
vi.mock("../components/SavePlaybookSection", () => ({ SavePlaybookSection: () => null }));
vi.mock("./offlineFallback", () => ({ withOfflineFallback: async (fn: any) => ({ ran: true, result: await fn() }) }));

import RisksScreen from "../app/risks/index";
import RunScreen from "../app/runs/[id]";
import { setLocale, t } from "./i18n";
import { REFUSAL_COPY } from "./refusalCopy";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const T0 = "2026-12-27T08:00:00.000Z";
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const step = (o: object) => ({ id: "s1", name: "Write", stepIndex: 0, status: "FAILED", toolCalls: [], ...o });
let run: any, risks: any[], explain: { body: unknown; status: number };
let screen: ReturnType<typeof mountScreen>;

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("session-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  run = { id: "run-1", status: "FAILED", createdAt: T0, completedAt: T0, steps: [], approvals: [], pipeline: { id: "p1", name: "Report" } };
  risks = [];
  explain = { body: { error: "Provider spend blocked: the run waits", errorReason: { code: "RUN_WAITS", params: {} } }, status: 422 };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    return path.includes("/explain") ? reply(explain.body, explain.status) : path.startsWith("/runs/run-1") ? reply(run) : path.startsWith("/dashboard/risk-events") ? reply(risks) : reply({ error: "Not found" }, 404);
  }));
});
afterEach(() => { screen?.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

const open = async (page: () => any) => { screen = mountScreen(() => createElement(page)); await screen.settle(); return screen.texts(); };
const small = REFUSAL_COPY.en.limitTooSmall;

describe("the run screen", () => {
  it("says the reason of the run and of a step in the person's words, without the server's text", async () => {
    const error = "Provider spend blocked: the run's limit of 0.5 USD is too small.";
    const errorReason = { code: "RUN_LIMIT_TOO_SMALL", params: { limitUsd: 0.5, callUsd: 0.7, leftUsd: 0.3, neededUsd: 0.900001 } };
    run = { ...run, error, errorReason, steps: [step({ reasoning: `Step failed: ${error}`, error, noteReason: errorReason })] };
    const shown = await open(RunScreen);
    const said = small.replace("{limitUsd}", "$0.50").replace("{callUsd}", "$0.70").replace("{leftUsd}", "$0.30").replace("{neededUsd}", "$0.900001");
    expect(shown.filter(text => text === said)).toHaveLength(2);
    expect(shown.join("\n")).not.toContain("Provider spend blocked");
  });

  it("an explanation refused with a code from later: the server's text, not a fault in the person's input", async () => {
    run = { ...run, error: "boom" };
    useAppStore.getState().setAiConsentAt(T0);
    await open(RunScreen);
    screen.press(t("runExplain.button"));
    await screen.settle();
    expect(screen.texts().join("\n")).toContain("The server refused this.\n\nThe server’s message:\nProvider spend blocked: the run waits");
  });

  it("an explanation that failed on the server may have been charged: no word of trying again shortly", async () => {
    explain = { body: { error: "Internal server error" }, status: 500 };
    run = { ...run, error: "boom" };
    useAppStore.getState().setAiConsentAt(T0);
    await open(RunScreen);
    screen.press(t("runExplain.button"));
    await screen.settle();
    expect(screen.texts()).toContain(REFUSAL_COPY.en.outcomeUnknown);
    expect(screen.texts()).not.toContain(t("common.serverError"));
  });

  it("an open call says that it may have been charged, with the server's text below", async () => {
    run = { ...run, error: "Provider spend blocked: pending receipt", errorReason: { code: "SPEND_OUTCOME_UNKNOWN", params: {} } };
    const shown = await open(RunScreen);
    expect(shown).toContain(REFUSAL_COPY.en.outcomeUnknown);
    expect(shown).toContain("Provider spend blocked: pending receipt");
  });

  it.each([["an older server", {}], ["a later code", { errorReason: { code: "FROM_LATER", params: { x: {} } }, noteReason: { code: "FROM_LATER" } }], ["an odd value", { errorReason: 5, noteReason: [] }]])(
    "%s: a general sentence, never an empty place", async (_, extra) => {
      setLocale("tr", { persist: false });
      run = { ...run, error: "Monthly spend limit reached", ...extra, steps: [step({ reasoning: "Step failed: boom", error: "boom", ...extra })] };
      const shown = await open(RunScreen);
      expect(shown.filter(text => text === "Sunucunun iletisi:")).toHaveLength(2);
      expect(shown).toContain("Monthly spend limit reached");
      expect(shown).toContain("Step failed: boom");
    });

  it("an agent's own note stays as it was", async () => {
    run = { ...run, status: "COMPLETED", steps: [step({ status: "COMPLETED", reasoning: "I read the report." })] };
    const shown = await open(RunScreen);
    expect(shown).toContain("I read the report.");
    expect(shown).not.toContain(REFUSAL_COPY.en.general);
  });
});

describe("the list of risks", () => {
  const row = (id: string, reason: string, extra: object = {}) => ({ id, action: "governance.hard_stop", details: { reason }, createdAt: T0, ...extra });
  it("says a known stop, and shows the text of every other one below a general sentence", async () => {
    risks = [row("1", 'Agent "Ada" is locked', { errorReason: { code: "AGENT_LOCKED", params: { agent: "Ada" } } }), row("2", "Something else", { errorReason: null }), row("3", "Job budget exhausted")];
    const shown = await open(RisksScreen);
    expect(shown).toContain(REFUSAL_COPY.en.agentLocked.replace("{agent}", "Ada"));
    expect(shown).not.toContain('Agent "Ada" is locked');
    expect(shown.filter(text => text === REFUSAL_COPY.en.general)).toHaveLength(2);
    expect(shown).toContain("Something else");
    expect(shown).toContain("Job budget exhausted");
  });
});
