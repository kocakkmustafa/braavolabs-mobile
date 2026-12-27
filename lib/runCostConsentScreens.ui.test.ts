import { randomUUID } from "node:crypto";
import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MAL-02: the three starts by a person (workflow screen, Run on the workflows tab, start from an imported draft) with
// RUN_COST_CONSENT_PHONE ON, through quote, sheet, answer and start. Real screens, sheet, hook, store, api client and
// translations; the server is synthetic. Not a device test: it proves nothing about how the sheet looks or animates.
const ui = vi.hoisted(() => ({ on: true, focused: true, blur: new Set<() => void>(), push: vi.fn(), alert: vi.fn() }));
vi.mock("./decisionQueueConfig", async original => {
  const real = await original<typeof import("./decisionQueueConfig")>();
  return { ...real, get RUN_COST_CONSENT_PHONE() { return ui.on; } };
});
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator", "RefreshControl"].map(n => [n, n])),
  Animated: { Value: class { interpolate() { return this; } }, timing: () => ({ start: () => {} }), parallel: () => ({ start: () => {} }) },
  Easing: { out: () => () => 0, cubic: () => 0 },
  Platform: { OS: "ios", select: (o: any) => o.ios }, Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} }, AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  Alert: { alert: ui.alert }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => ui.focused, addListener: (name: string, cb: () => void) => {
    if (name === "blur") ui.blur.add(cb);
    return () => { ui.blur.delete(cb); };
  } };
  const router = { push: ui.push };
  return { useNavigation: () => navigation, useRouter: () => router, useLocalSearchParams: () => ({ id: "pipe-1" }) };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: "light" }, NotificationFeedbackType: { Success: "success", Error: "error" } }));
vi.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useFocusPoll", () => ({ useFocusPoll: (load: () => Promise<void>) => { useEffect(() => { void load(); }, [load]); } }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("./useRevealAboveKeyboard", () => ({ useRevealAboveKeyboard: () => ({ scroll: {}, section: {} }) }));
// Neighbours with no part in a start.
vi.mock("../components/NativeAnimated", () => ({ AnimatedView: "View" }));
vi.mock("../components/MeshBackground", () => ({ MeshBackground: () => null }));
vi.mock("../components/BackHeader", () => ({ BackHeader: () => null }));
vi.mock("../components/Header", () => ({ Header: () => null }));
vi.mock("../components/DigestCard", () => ({ DigestCard: () => null }));
vi.mock("../components/StatusDot", () => ({ StatusDot: () => null }));
vi.mock("../components/StatusPill", () => ({ StatusPill: () => null }));
vi.mock("../components/Skeleton", () => ({ Skeleton: () => null }));
vi.mock("../components/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import WorkflowsRoute from "../app/(tabs)/workflows";
import WorkflowDetailRoute from "../app/workflows/[id]";
import { DraftWorkflowStart } from "../components/DraftWorkflowStart";
import { RunCostApproval } from "../components/RunCostApproval";
import { setApiRefreshHook } from "./api";
import { draftStartState } from "./draftStart";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { refusalText } from "./refusalCopy";
import { runCostCopy } from "./runCostConsentCopy";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const PIPE = { id: "pipe-1", companyId: "co-1", name: "Offer review", description: null, steps: [{ name: "Read" }], createdAt: "2026-01-01T00:00:00Z" };
const quoteId = (c: string) => c.repeat(64);
const quote = (over: Record<string, unknown> = {}) => ({ version: "run-cost-quote.v1", pipelineId: "pipe-1", status: "verified",
  upperBoundUsd: "12.500000", taskBudgetUsd: "12.500000", unverifiedReasons: [], quoteId: quoteId("a"), ...over });
const UNBOUNDED = { status: "unbounded", upperBoundUsd: null, taskBudgetUsd: null };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const accepted = () => reply({ id: "run-1", pipelineId: "pipe-1", workspaceId: "co-1" }, 201);

let server: { quote: () => unknown; run: () => unknown };
let requests: { method: string; path: string; body: any }[];
let screen: ReturnType<typeof mountScreen>;

const to = (end: string) => requests.filter(r => r.method === "POST" && r.path === `/pipelines/pipe-1/${end}`);
const sheet = () => screen.all().find(n => n.type === "Modal");
const settle = () => screen.settle();
const signIn = (who: string) => useAppStore.getState().setAuth(randomUUID(), `tenant-${who}`, { id: who, email: `${who}@example.invalid`, name: who });
const approve = async () => { screen.press(runCostCopy("approve")); await settle(); };

const CALLERS = {
  "workflow screen": {
    root: () => createElement(WorkflowDetailRoute),
    tap: async () => { screen.press(t("workflowDetail.runPipeline")); await settle(); },
    startButton: () => screen.button(t("workflowDetail.runPipeline")),
    said: () => screen.texts(),
  },
  "workflows tab": {
    root: () => createElement(WorkflowsRoute),
    tap: async () => { screen.press(t("workflows.runA11y", { name: PIPE.name })); await settle(); },
    startButton: () => screen.button(t("workflows.runA11y", { name: PIPE.name })),
    said: () => ui.alert.mock.calls.map(c => c[1]),
  },
  "imported draft": {
    root: () => createElement(DraftWorkflowStart, { text: "Summarise the offer", onStarted: () => {} }),
    tap: async () => {
      if (!screen.button(t("chat.startNow"))) {
        screen.press(t("chat.startWorkflow"));
        await settle();
        screen.press(PIPE.name);
      }
      screen.press(t("chat.startNow"));
      await settle();
    },
    startButton: () => screen.button(t("chat.startNow")) ?? screen.button(t("chat.startWorkflow")),
    said: () => screen.texts(),
  },
};
type Caller = keyof typeof CALLERS;
const each = Object.keys(CALLERS) as Caller[];
/** The two that read the limit again after a refused start. */
const rereading = each.filter(c => c !== "imported draft");

async function mount(caller: Caller) {
  screen = mountScreen(CALLERS[caller].root);
  await settle();
  return CALLERS[caller];
}

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  setApiRefreshHook(null);
  ui.on = true; ui.focused = true;
  ui.blur.clear(); ui.push.mockReset(); ui.alert.mockReset();
  signIn("A");
  useAppStore.getState().setAiConsentAt("2026-01-01T00:00:00Z");
  server = { quote: () => reply({ quote: quote(), consentRequired: true }), run: accepted };
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "").replace(/\?once=[0-9a-f-]{36}$/, ""); // the id of one press: paidOnce.test.ts
    const method = init.method ?? "GET";
    requests.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined });
    if (path === "/pipelines/pipe-1/cost-quote") return server.quote();
    if (path === "/pipelines/pipe-1/run") return server.run();
    if (path === "/pipelines") return reply([PIPE]);
    if (path === "/pipelines/pipe-1") return reply({ ...PIPE, company: { status: "ACTIVE" } });
    if (path === "/companies") return reply([{ id: "co-1", name: "First" }]);
    if (path.startsWith("/dashboard/runs")) return reply({ runs: [], total: 0 });
    return reply({ error: "not part of this test" }, 500);
  }));
});
afterEach(() => { screen.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); setLocale("en", { persist: false }); });

describe.each(each)("cost approval, flag ON: %s", name => {
  it("shows the limit, starts nothing by itself, and sends exactly the approved limit once", async () => {
    const caller = await mount(name);
    await caller.tap();
    expect(screen.texts()).toContain("$12.50");
    expect(to("run")).toHaveLength(0);
    await approve();
    expect(to("run")).toHaveLength(1);
    expect(to("run")[0].body.costConsent).toEqual({ quoteId: quoteId("a"), upperBoundUsd: "12.500000" });
    expect(sheet()).toBeUndefined();
    expect(ui.push).toHaveBeenCalledExactlyOnceWith("/runs/run-1");
  });

  it("an unknown limit is shown as unknown, never as an amount, and approved as null", async () => {
    server.quote = () => reply({ quote: quote(UNBOUNDED), consentRequired: true });
    const caller = await mount(name);
    await caller.tap();
    const amount = screen.all().find(n => n.props.testID === "run-cost-amount")!;
    expect(amount.children).toEqual([runCostCopy("unknown")]);
    expect(screen.texts().join("|")).not.toMatch(/\$\s?\d/);
    await approve();
    expect(to("run")[0].body.costConsent).toEqual({ quoteId: quoteId("a"), upperBoundUsd: null });
  });

  it("cancel starts nothing, says nothing, and the next tap asks again", async () => {
    const caller = await mount(name);
    await caller.tap();
    screen.press(runCostCopy("cancel"));
    await settle();
    expect(sheet()).toBeUndefined();
    expect(ui.alert).not.toHaveBeenCalled();
    await caller.tap();
    expect(to("cost-quote")).toHaveLength(2);
    await approve();
    expect(to("run")).toHaveLength(1);
  });

  it("a double tap on Run asks once, and a double tap on Approve starts once", async () => {
    const caller = await mount(name);
    if (name === "imported draft") { screen.press(t("chat.startWorkflow")); await settle(); screen.press(PIPE.name); }
    const tap = caller.startButton()!.props.onPress;
    tap(); tap();
    await settle();
    expect(to("cost-quote")).toHaveLength(1);
    const yes = screen.button(runCostCopy("approve"))!.props.onPress;
    yes(); yes();
    await settle();
    expect(to("run")).toHaveLength(1);
  });

  it("leaving the screen closes the sheet as not approved; a late approval starts nothing and Run is free again", async () => {
    const caller = await mount(name);
    await caller.tap();
    const late = screen.button(runCostCopy("approve"))!.props.onPress;
    ui.focused = false;
    [...ui.blur].forEach(cb => cb());
    expect(sheet()).toBeUndefined();
    ui.focused = true; // Back again before the old answer arrives.
    late();
    await settle();
    expect(to("run")).toHaveLength(0);
    expect(ui.push).not.toHaveBeenCalled();
    expect(caller.startButton()!.props.disabled).toBeFalsy();
    await caller.tap();
    expect(sheet()).toBeDefined();
    late(); // The press of the first sheet is no answer to the second.
    await settle();
    expect(sheet()).toBeDefined();
    expect(to("run")).toHaveLength(0);
    await approve();
    expect(to("run")).toHaveLength(1);
  });

  it.each(["sign-out", "another account"])("%s closes the sheet as not approved", async change => {
    const caller = await mount(name);
    await caller.tap();
    const late = screen.button(runCostCopy("approve"))!.props.onPress;
    const generation = useAppStore.getState().sessionGeneration;
    if (change === "sign-out") useAppStore.getState().clearAuth(); else signIn("B");
    expect(sheet()).toBeUndefined();
    late();
    await settle();
    expect(to("run")).toHaveLength(0);
    expect(ui.push).not.toHaveBeenCalled();
    expect(draftStartState(generation).pending).toBe(false);
  });

  it("a rotated access token is the same person: the sheet stays", async () => {
    const caller = await mount(name);
    await caller.tap();
    useAppStore.setState({ token: randomUUID() });
    expect(sheet()).toBeDefined();
    await approve();
    expect(to("run")).toHaveLength(1);
  });

  it("unmounting ends the wait and starts nothing", async () => {
    const caller = await mount(name);
    await caller.tap();
    const late = screen.button(runCostCopy("approve"))!.props.onPress;
    const generation = useAppStore.getState().sessionGeneration;
    screen.unmount();
    late();
    await new Promise(done => setTimeout(done, 10));
    expect(to("run")).toHaveLength(0);
    expect(draftStartState(generation).pending).toBe(false);
    expect(ui.blur.size).toBe(0);
  });

  it.each([["is refused after 120 seconds", undefined, 120_001, 0], ["works while the phone's clock is ahead of the server's", -60_000, 30_001, 1]])("an approval %s", async (_n, valid, after, starts) => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    if (valid) server.quote = () => reply({ quote: quote({ validUntil: new Date(now + valid).toISOString() }), consentRequired: true });
    const caller = await mount(name);
    await caller.tap();
    clock.mockReturnValue(now + after);
    await approve();
    expect(to("run")).toHaveLength(starts);
    if (starts) return;
    expect(caller.said()).toContain(runCostCopy("expired"));
    expect(caller.startButton()!.props.disabled).toBeFalsy();
  });

  it("an unreadable quote opens no sheet and starts nothing", async () => {
    server.quote = () => reply({ quote: quote({ validUntil: "soon" }), consentRequired: true });
    const caller = await mount(name);
    await caller.tap();
    expect(sheet()).toBeUndefined();
    expect(to("run")).toHaveLength(0);
    expect(caller.said()).toContain(runCostCopy("unreadable"));
  });
});

describe.each(rereading)("a refused start, flag ON: %s", name => {
  const stale = () => reply({ error: "conflict", code: "cost-consent-stale" }, 409);

  it("a moved limit is told, never resent, and shown on the next tap", async () => {
    server.run = () => {
      server.quote = () => reply({ quote: quote({ quoteId: quoteId("b"), upperBoundUsd: "20.000000", taskBudgetUsd: "20.000000" }), consentRequired: true });
      return stale();
    };
    const caller = await mount(name);
    await caller.tap();
    await approve();
    expect(caller.said()).toContain(runCostCopy("changed"));
    expect(to("run")).toHaveLength(1);
    expect(sheet()).toBeUndefined();
    server.run = accepted;
    await caller.tap();
    expect(screen.texts()).toContain("$20.00");
    await approve();
    expect(to("run")[1].body.costConsent).toEqual({ quoteId: quoteId("b"), upperBoundUsd: "20.000000" });
  });

  it("a limit that cannot be read any more is told", async () => {
    server.run = () => { server.quote = () => reply({ error: "down" }, 500); return stale(); };
    const caller = await mount(name);
    await caller.tap();
    await approve();
    expect(caller.said()).toContain(runCostCopy("unreadable"));
    expect(to("run")).toHaveLength(1);
  });

  it.each(["a", "b"])("another conflict keeps the company text, also when the quote id moved with time (%s)", async id => {
    server.run = () => { server.quote = () => reply({ quote: quote({ quoteId: quoteId(id) }), consentRequired: true }); return reply({ error: "conflict" }, 409); };
    const caller = await mount(name);
    await caller.tap();
    await approve();
    expect(caller.said()).toContain(t("workflowDetail.companyConflict"));
    expect(to("run")).toHaveLength(1);
  });

  it.each([
    ["global Stop", 409, { error: "Synthetic stop", code: "SCOPE_STOPPED", errorReason: { code: "SCOPE_STOPPED", params: {} } }, () => refusalText("globalStop")],
    ["a limit, 422 since the server knows codes", 422, { error: "Synthetic limit", errorReason: { code: "MONTH_LIMIT_REACHED", params: {} } }, () => refusalText("monthLimit")],
  ])("a start refused by %s says why, not the company conflict, and is not sent again", async (_n, status, body, said) => {
    server.run = () => reply(body, status);
    const caller = await mount(name);
    await caller.tap();
    await approve();
    expect(caller.said()).toContain(said());
    expect(caller.said()).not.toContain(t("workflowDetail.companyConflict"));
    expect(to("run")).toHaveLength(1);
    expect(caller.startButton()).toBeDefined();
  });
});

it("the workflow screen sends the typed budget with the quote and with the start", async () => {
  const caller = await mount("workflow screen");
  screen.all().find(n => n.type === "TextInput")!.props.onChangeText("5");
  await caller.tap();
  await approve();
  expect(to("cost-quote")[0].body).toEqual({ budget: { maxUsd: 5 } });
  expect(to("run")[0].body.budget).toEqual({ maxUsd: 5 });
});

describe.each(each)("flag OFF: %s", name => {
  beforeEach(() => { ui.on = false; });

  it("starts as before: no quote, no sheet, no consent", async () => {
    const caller = await mount(name);
    await caller.tap();
    expect(to("cost-quote")).toHaveLength(0);
    expect(sheet()).toBeUndefined();
    expect(to("run")).toHaveLength(1);
    expect(to("run")[0].body).not.toHaveProperty("costConsent");
    expect(ui.push).toHaveBeenCalledExactlyOnceWith("/runs/run-1");
  });

  it.each(SUPPORTED_LOCALES)("%s: a server that demands consent gets an honest text, not the company conflict", async locale => {
    setLocale(locale, { persist: false });
    server.run = () => reply({ error: "conflict", code: "cost-consent-required" }, 409);
    const caller = await mount(name);
    await caller.tap();
    expect(caller.said()).toContain(runCostCopy("phoneTooOld", locale));
    expect(caller.said()).not.toContain(t("workflowDetail.companyConflict"));
    expect(to("run")).toHaveLength(1);
  });
});

describe("the approval line of a run", () => {
  const consentedAt = "2026-12-23T12:00:00.000Z";
  const line = (value: unknown) => {
    screen = mountScreen(() => createElement(RunCostApproval, { value }));
    return screen.texts();
  };
  it.each(SUPPORTED_LOCALES)("%s: the verified amount with its date; without a verified limit no amount", locale => {
    setLocale(locale, { persist: false });
    const [verified] = line({ status: "verified", upperBoundUsd: "12.500000", taskBudgetUsd: "12.500000", consentedAt });
    expect(verified).toContain("⁦$12.50⁩");
    expect(verified).not.toMatch(/[{}]|—/);
    for (const status of ["unverified", "unbounded"]) {
      const [text] = line({ status, upperBoundUsd: null, taskBudgetUsd: status === "unverified" ? "5.000000" : null, consentedAt });
      expect(text).not.toMatch(/[${}]|—/);
      expect(text.length).toBeGreaterThan(10);
    }
  });
  it.each([null, undefined, {}, { status: "verified", upperBoundUsd: null, consentedAt }])("no line for %j", value => {
    expect(line(value)).toEqual([]);
  });
});
