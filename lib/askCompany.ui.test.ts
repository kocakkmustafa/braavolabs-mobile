import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MAL-08: a question for one company, on the real chat screen with the real company and model pickers, api client, store
// and translations, EXPO_PUBLIC_ASK_COMPANY ON. The server is synthetic but keeps the platform rule: a named company
// binds the choices and, once its limit is reached, 402 SPEND_STOPPED. Not a device test and no live model.
const ui = vi.hoisted(() => ({ push: vi.fn(), focus: [] as (() => void)[], dismiss: vi.fn(), keyboard: new Map<string, Set<() => void>>() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) }, Alert: { alert: () => {} }, NativeModules: {},
  Keyboard: { dismiss: ui.dismiss, addListener: (name: string, run: () => void) => {
    const set = ui.keyboard.get(name) ?? new Set<() => void>();
    ui.keyboard.set(name, set.add(run));
    return { remove: () => { set.delete(run); } };
  } },
  AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", async () => {
  const { useEffect } = await import("react");
  const router = { push: ui.push };
  // The first focus comes with the mount; `ui.focus` holds what a later one calls.
  const useFocusEffect = (run: () => void) => useEffect(() => { run(); ui.focus.push(run); return () => { ui.focus = ui.focus.filter(f => f !== run); }; }, [run]);
  return { useFocusEffect, useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }), useRouter: () => router };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useAuthGuard", () => ({ useAuthGuard: () => ({ hydrated: true, token: "t" }) }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../components/DrawerHost", () => ({ DrawerHost: ({ children }: any) => children }));
vi.mock("../components/NowSheet", () => ({ NowButton: () => null }));
vi.mock("../components/ValarChat", () => ({ ValarHeader: () => null, ValarStatusLine: "StatusLine", ValarEmpty: () => null }));
vi.mock("../components/ReportOutput", () => ({ ReportOutputRow: () => null }));
vi.mock("../components/VoiceControls", () => ({ MicButton: () => null, SpeakButton: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import ChatScreen from "../app/chat/index";
import { setLocale, t } from "./i18n";
import { refusalText } from "./refusalCopy";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const PAIR = { provider: "SYNTHETIC", model: "paid" };
const LOCAL = { provider: "OLLAMA", model: "local" };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
/** `binds`: the server ties choices to a company (its switch is on). */
let server: { over: boolean; binds: boolean; gone: boolean; refuse: { status: number; code?: string; errorReason?: unknown } | null; goneAtQuestion: boolean; conversation: string; lostConversation: string | null; slow: Promise<void> | null; refuseOptions: number; slowQuestion: Promise<void> | null };
let requests: { method: string; path: string; body: any }[];
let screen: ReturnType<typeof mountScreen>;
const last = () => requests.at(-1)!;

beforeEach(async () => {
  vi.stubEnv("EXPO_PUBLIC_ASK_COMPANY", "1");
  vi.stubGlobal("requestAnimationFrame", () => 0);
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  ui.push.mockReset();
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  useAppStore.getState().setAiConsentAt("2026-01-01T00:00:00Z");
  useAppStore.getState().setChatMessages([]);
  server = { over: false, binds: true, gone: false, goneAtQuestion: false, refuse: null, conversation: "11111111-1111-4111-8111-111111111111", lostConversation: null, slow: null, refuseOptions: 0, slowQuestion: null };
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "").replace(/\?once=[0-9a-f-]{36}$/, ""); // the id of one press: paidOnce.test.ts
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ method: init.method ?? "GET", path, body });
    if (path === "/companies") return reply([{ id: "co-1", name: "Acme", status: "ACTIVE" }, { id: "co-9", name: "Old", status: "ARCHIVED" }]);
    if (server.gone && (path.includes("companyId=") || body?.companyId)) return reply({ error: "Company not found" }, 404);
    if (server.goneAtQuestion && body?.companyId) { server.gone = true; return reply({ error: "Company not found" }, 404); }
    if (server.slow && path.includes("companyId=")) await server.slow;
    if (path === "/research/conversations") return reply({ id: server.conversation }, 201);
    if (server.lostConversation && body?.conversationId === server.lostConversation) return reply({ error: "Conversation not found" }, 404);
    if (server.refuse && body?.companyId) return reply({ error: "refused", code: server.refuse.code, errorReason: server.refuse.errorReason }, server.refuse.status);
    if (server.refuseOptions && path.startsWith("/research/cascade/options")) return reply(server.refuseOptions === 200 ? { selectionContract: "exact-single-v1", companyId: "co-1" } : { error: "unavailable" }, server.refuseOptions);
    if (path.startsWith("/research/cascade/options")) {
      const bound = server.binds && path.includes("companyId=co-1");
      return reply({
        selectionContract: "exact-single-v1", ...(bound ? { companyId: "co-1" } : {}),
        selections: [PAIR, LOCAL].map(p => ({ ...p, reasoningEfforts: [], ...(bound ? { refusal: server.over && p === PAIR ? "budget" : null } : {}) })),
      });
    }
    if (server.over && body?.companyId && body.selection?.provider !== "OLLAMA") {
      return reply({ error: "Spend limit reached", code: "SPEND_STOPPED", details: { scope: "company", raiseCompanyId: "co-1" } }, 402);
    }
    if (server.slowQuestion) await server.slowQuestion;
    const used = body?.selection ?? PAIR;
    return reply({ answer: "Synthetic answer", ...used, totalCostUsd: 0.001, escalated: false, attempts: [used], ...(body?.selection ? { selection: used } : {}) });
  }));
});
afterEach(() => { screen.unmount(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const open = () => { screen = mountScreen(() => createElement(ChatScreen)); };

const companyButton = (name: string) => `${t("askCompany.label")}: ${name}`;
const modelButton = (name = t("chat.modelAutomatic")) => `${t("chat.modelLabel")}: ${name}`;
async function pickCompany() {
  screen.press(companyButton(t("askCompany.none")));
  await screen.settle();
  screen.press("Acme");
  await screen.settle();
}
const input = () => screen.all().find(n => n.type === "TextInput")!;
async function ask(text: string) {
  input().props.onChangeText(text);
  screen.press(t("chat.send"));
  await screen.settle();
}

describe("Ask for one company", () => {
  it("offers the companies that are not archived and names the chosen one in the question", async () => {
    open();
    screen.press(companyButton(t("askCompany.none")));
    await screen.settle();
    expect(screen.button("Old")).toBeUndefined();
    screen.press("Acme");
    await screen.settle();
    expect(screen.button(companyButton("Acme"))).toBeDefined();
    await ask("first");
    expect(last()).toEqual({ method: "POST", path: "/research/cascade", body: { prompt: "first", companyId: "co-1" } });
  });

  it("a reached limit: the question comes back, the company screen is offered, and a free local model still answers", async () => {
    server.over = true;
    open();
    await pickCompany();
    await ask("expensive");
    expect(screen.texts()).toContain(t("askCompany.limitReached", { company: "Acme" }));
    expect(input().props.value).toBe("expensive");
    // Only the sentence about the limit: no "Something went wrong" above it.
    const said = screen.all().flatMap(n => [n.props.label, n.props.accessibilityLabel, ...n.children]);
    expect([said.includes(t("common.error")), said.includes(t("askCompany.limitReached", { company: "Acme" }))]).toEqual([false, true]);
    screen.press(t("launch.raiseAction"));
    expect(ui.push).toHaveBeenCalledWith("/companies/co-1");
    // The note was about that question: back from the company screen it does not claim the limit still stands.
    expect(screen.button(t("launch.raiseAction"))).toBeUndefined();

    screen.press(modelButton());
    await screen.settle();
    expect(last().path).toBe("/research/cascade/options?companyId=co-1");
    expect(() => screen.press(`SYNTHETIC · paid. ${t("agentModel.refusal.budget")}`)).toThrow(/disabled/);
    screen.press("OLLAMA · local");
    screen.press(t("chat.modelApply"));
    await ask("cheap");
    expect(last().body).toEqual({ prompt: "cheap", selection: LOCAL, companyId: "co-1" });
    expect(screen.button(t("launch.raiseAction"))).toBeUndefined();
  });

  it("beside an open keyboard the list and the notes wait, and come back when it closes", async () => {
    const keyboard = (name: string) => ui.keyboard.get(name)!.forEach(run => run());
    open();
    keyboard("keyboardDidShow");
    ui.dismiss.mockClear();
    screen.press(companyButton(t("askCompany.none")));
    expect(ui.dismiss).toHaveBeenCalledTimes(1);
    await screen.settle();
    expect(screen.button("Acme")).toBeUndefined();
    keyboard("keyboardDidHide");
    screen.press("Acme");
    await screen.settle();

    server.over = true;
    keyboard("keyboardDidShow");
    ui.dismiss.mockClear();
    await ask("expensive");
    expect(ui.dismiss).toHaveBeenCalled();
    expect(screen.button(t("launch.raiseAction"))).toBeUndefined();
    keyboard("keyboardDidHide");
    expect(screen.texts()).toContain(t("askCompany.limitReached", { company: "Acme" }));
    expect(screen.button(t("launch.raiseAction"))).toBeDefined();

    // The same refusal again, and a company that is gone: each closes the keyboard, so neither stays unseen.
    keyboard("keyboardDidShow");
    ui.dismiss.mockClear();
    await ask("expensive again");
    expect(ui.dismiss).toHaveBeenCalled();
    server.over = false;
    server.gone = true;
    ui.dismiss.mockClear();
    await ask("late");
    expect(ui.dismiss).toHaveBeenCalled();
    keyboard("keyboardDidHide");
    expect(screen.texts()).toContain(t("askCompany.gone"));
  });

  it("a limit that is reached after another pick failed is still seen", async () => {
    const keyboard = (name: string) => ui.keyboard.get(name)!.forEach(run => run());
    open();
    await pickCompany();
    screen.press(companyButton("Acme"));
    await screen.settle();
    server.gone = true;
    screen.press("Acme");
    await screen.settle();
    expect(screen.texts()).toContain(t("askCompany.gone"));
    server.gone = false;
    server.over = true;
    keyboard("keyboardDidShow");
    ui.dismiss.mockClear();
    await ask("expensive");
    expect(ui.dismiss).toHaveBeenCalled();
    keyboard("keyboardDidHide");
    expect(screen.texts()).not.toContain(t("askCompany.gone"));
    expect(screen.button(t("launch.raiseAction"))).toBeDefined();
  });

  it("a pick that fails beside an open keyboard closes it, so the reason is seen", async () => {
    const keyboard = (name: string) => ui.keyboard.get(name)!.forEach(run => run());
    open();
    screen.press(companyButton(t("askCompany.none")));
    await screen.settle();
    server.gone = true;
    screen.press("Acme");
    keyboard("keyboardDidShow");
    ui.dismiss.mockClear();
    await screen.settle();
    expect(ui.dismiss).toHaveBeenCalledTimes(1);
    keyboard("keyboardDidHide");
    expect(screen.texts()).toContain(t("askCompany.gone"));
  });

  it("another company starts again from the automatic model", async () => {
    open();
    screen.press(modelButton());
    await screen.settle();
    screen.press("SYNTHETIC · paid");
    screen.press(t("chat.modelApply"));
    expect(screen.button(modelButton("SYNTHETIC · paid"))).toBeDefined();
    await pickCompany();
    expect(screen.button(modelButton())).toBeDefined();
  });

  it("a server that would ignore the company is not taken as bound to it", async () => {
    server.binds = false;
    open();
    await pickCompany();
    expect(screen.texts()).toContain(t("askCompany.unsupported"));
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
    await ask("whole workspace");
    expect(last().body).toEqual({ prompt: "whole workspace" });
  });

  it("a company that is gone is let go: the question comes back and the next one is for the workspace", async () => {
    open();
    await pickCompany();
    server.gone = true;
    await ask("late");
    expect(screen.texts()).toContain(t("askCompany.gone"));
    expect(input().props.value).toBe("late");
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
    await ask("late");
    expect(last().body).toEqual({ prompt: "late" });
  });

  it("nothing can be sent while the server has not answered for the picked company", async () => {
    open();
    input().props.onChangeText("for Acme only");
    let answer = () => {};
    server.slow = new Promise(resolve => { answer = resolve; });
    await pickCompany();
    expect(() => screen.press(t("chat.send"))).toThrow(/disabled/);
    answer();
    await screen.settle();
    screen.press(t("chat.send"));
    await screen.settle();
    expect(last().body).toEqual({ prompt: "for Acme only", companyId: "co-1" });
  });

  it("a refusal by the company's rules is named and the question comes back", async () => {
    open();
    await pickCompany();
    for (const [refuse, text] of [
      [{ status: 422, code: "MODEL_NOT_AVAILABLE" }, "agentModel.refusal.budget-unreadable"], [{ status: 403 }, "agentModel.refusal.policy"],
    ] as const) {
      server.refuse = refuse;
      await ask("again");
      expect(screen.texts()).toContain(t(text));
      expect(input().props.value).toBe("again");
    }
  });

  it("the workspace's limit and a missing seat are not said to be the company's", async () => {
    open();
    await pickCompany();
    server.refuse = { status: 402, code: "SPEND_STOPPED", errorReason: { code: "SPEND_STOPPED", params: { scope: "tenant" } } };
    await ask("again");
    expect(screen.texts()).toContain(`${refusalText("stepLimitReached")} ${refusalText("limitOf.tenant")}`);
    expect(screen.texts().join("\n")).not.toContain(t("askCompany.limitReached", { company: "Acme" }));
    server.refuse = { status: 402, code: "SPEND_STOPPED", errorReason: { code: "SPEND_STOPPED", params: { scope: "company" } } };
    await ask("again");
    expect(screen.texts()).toContain(t("askCompany.limitReached", { company: "Acme" }));
    server.refuse = { status: 403, code: "SEAT_REQUIRED" };
    await ask("again");
    expect(screen.texts()).toContain(refusalText("seat"));
    expect(input().props.value).toBe("again");
  });

  it("does not say that nothing was sent when earlier work may have cost money, nor that a limit was reached when paid calls were stopped", async () => {
    open();
    await pickCompany();
    const reached = t("askCompany.limitReached", { company: "Acme" }), paid = refusalText("paidBefore");
    for (const [refuse, said] of [
      [{ status: 402, code: "SPEND_STOPPED", errorReason: { code: "SPEND_STOPPED", params: { scope: "company", mayHaveCost: 1 } } }, `${refusalText("stepLimitReached")} ${refusalText("limitOf.company")} ${paid}`],
      [{ status: 402, code: "SPEND_STOPPED", errorReason: { code: "SPEND_HALTED", params: {} } }, refusalText("halted")],
      [{ status: 403, code: "TEAM_RULES_UNREADABLE", errorReason: { code: "TEAM_RULES_UNREADABLE", params: {} } }, refusalText("teamUnread")],
    ] as const) {
      server.refuse = refuse;
      await ask("again");
      expect(screen.texts().join("\n")).toContain(said);
      expect(screen.texts().join("\n")).not.toContain(reached);
      expect(screen.texts()).not.toContain(t("agentModel.refusal.policy"));
      expect(input().props.value).toBe("again");
    }
    // The rule itself keeps its sentence.
    server.refuse = { status: 403, code: "TEAM_MODEL_DENIED", errorReason: { code: "TEAM_MODEL_DENIED", params: {} } };
    await ask("again");
    expect(screen.texts()).toContain(t("agentModel.refusal.policy"));
  });

  it("a fault of the server after the question went out is not called a failure to just repeat", async () => {
    open();
    await pickCompany();
    server.refuse = { status: 500 };
    await ask("again");
    expect(screen.texts()).toContain(refusalText("outcomeUnknown"));
    expect(screen.texts()).not.toContain(t("chat.errGeneric"));
    expect(input().props.value).toBe("again");
  });

  it("a lost conversation is not taken for a lost company", async () => {
    vi.stubEnv("EXPO_PUBLIC_CHAT_CONVERSATIONS", "1");
    open();
    await pickCompany();
    await ask("one");
    expect(last().body).toMatchObject({ companyId: "co-1", conversationId: server.conversation });
    server.lostConversation = server.conversation;
    await ask("two");
    await screen.settle();
    expect(screen.texts()).not.toContain(t("askCompany.gone"));
    expect(input().props.value).toBe("two");
    server.conversation = "22222222-2222-4222-8222-222222222222";
    await ask("two");
    await screen.settle();
    expect(last().body).toMatchObject({ prompt: "two", companyId: "co-1", conversationId: server.conversation });
  });

  it("a lost conversation does not make the chosen model unavailable", async () => {
    vi.stubEnv("EXPO_PUBLIC_CHAT_CONVERSATIONS", "1");
    open();
    await pickCompany();
    screen.press(modelButton());
    await screen.settle();
    screen.press("OLLAMA · local");
    screen.press(t("chat.modelApply"));
    server.lostConversation = server.conversation;
    await ask("one");
    await screen.settle();
    expect(screen.texts()).not.toContain(t("chat.modelUnsupported"));
    server.lostConversation = null;
    await ask("one");
    await screen.settle();
    expect(last().body).toMatchObject({ prompt: "one", selection: LOCAL, companyId: "co-1" });
  });

  it("the company of one session is gone in the next", async () => {
    open();
    await pickCompany();
    useAppStore.getState().setAuth("token-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    useAppStore.getState().setAiConsentAt("2026-01-01T00:00:00Z");
    await screen.settle();
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
    await ask("from B");
    expect(last().body).toEqual({ prompt: "from B" });
  });

  it("the company stays chosen when the chat is left and opened again", async () => {
    open();
    await pickCompany();
    screen.unmount();
    open();
    expect(screen.button(companyButton("Acme"))).toBeDefined();
    await ask("after the drawer");
    expect(last().body).toEqual({ prompt: "after the drawer", companyId: "co-1" });
    screen.press(companyButton("Acme"));
    await screen.settle();
    screen.press(t("askCompany.none"));
    screen.unmount();
    open();
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
  });

  it("a company left open in one sign-in is not there in the next", async () => {
    open();
    await pickCompany();
    screen.unmount();
    useAppStore.getState().setAuth("token-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    open();
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
  });

  it.each([false, true])("a server that stops tying questions to a company gets none for it (model chosen: %s)", async chosen => {
    vi.stubEnv("EXPO_PUBLIC_CHAT_CONVERSATIONS", "1");
    open();
    await pickCompany();
    if (chosen) {
      screen.press(modelButton());
      await screen.settle();
      screen.press("OLLAMA · local");
      screen.press(t("chat.modelApply"));
    }
    server.binds = false;
    await ask("for Acme only");
    expect(requests.filter(r => r.method === "POST")).toEqual([]);
    expect(screen.texts().filter(text => text === t("askCompany.unsupported"))).toHaveLength(2);
    expect(input().props.value).toBe("for Acme only");
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
    expect(screen.button(modelButton())).toBeDefined();
    await ask("whole workspace");
    expect(last().body).toEqual({ prompt: "whole workspace", conversationId: server.conversation });
  });

  it.each([503, 200])("a check without a usable answer (%s) sends no question, blames no model, and the company stays", async status => {
    open();
    await pickCompany();
    screen.press(modelButton());
    await screen.settle();
    screen.press("OLLAMA · local");
    screen.press(t("chat.modelApply"));
    server.refuseOptions = status;
    await ask("later");
    expect(requests.filter(r => r.method === "POST")).toEqual([]);
    expect(input().props.value).toBe("later");
    expect(screen.texts()).toContain(t("chat.errGeneric"));
    expect(screen.button(companyButton("Acme"))).toBeDefined();
  });

  it("the model list lets a company go that the server does not answer for any more", async () => {
    open();
    await pickCompany();
    server.binds = false;
    screen.press(modelButton());
    await screen.settle();
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
    expect(screen.texts()).toContain(t("askCompany.unsupported"));
  });

  it.each(["gone", "unsupported"] as const)("the open model sheet says why only Automatic is left when the company is %s, and can load again", async why => {
    open();
    await pickCompany();
    if (why === "gone") server.gone = true; else server.binds = false;
    screen.press(modelButton());
    await screen.settle();
    const reason = t(`askCompany.${why}`);
    const shown = (inSheet = screen.all()) => inSheet.filter(n => n.type === "Text" && n.props.accessibilityRole === "alert" && n.props.children === reason).length;
    expect(shown()).toBe(2); // under the company control and in the sheet
    expect(screen.texts()).not.toContain("SYNTHETIC · paid");
    screen.press(t("common.retry")); // now for the workspace
    await screen.settle();
    expect(last().path).toBe("/research/cascade/options");
    expect(screen.texts()).toContain("SYNTHETIC · paid");
    expect(shown()).toBe(2); // these choices are no longer the company's
  });

  it("a model chosen for a company that is gone leaves the open sheet on Automatic, ready to apply", async () => {
    open();
    await pickCompany();
    screen.press(modelButton());
    await screen.settle();
    screen.press("OLLAMA · local");
    screen.press(t("chat.modelApply"));
    await screen.settle();
    server.gone = true;
    screen.press(modelButton("OLLAMA · local"));
    await screen.settle();
    expect(screen.all().find(n => n.props.accessibilityLabel === t("chat.modelAutomatic") && n.props.accessibilityRole === "radio")!.props.accessibilityState).toEqual({ checked: true });
    screen.press(t("common.retry"));
    await screen.settle();
    const chosen = screen.all().filter(n => n.props.accessibilityRole === "radio" && n.props.accessibilityState?.checked);
    expect(chosen.map(n => n.props.accessibilityLabel)).toEqual([t("chat.modelAutomatic")]);
  });

  it("back from a raise Send opens by itself; a failed read changes nothing", async () => {
    open();
    await pickCompany();
    screen.press(modelButton());
    await screen.settle();
    screen.press("SYNTHETIC · paid");
    screen.press(t("chat.modelApply"));
    server.over = true;
    screen.press(modelButton("SYNTHETIC · paid"));
    await screen.settle();
    screen.press(t("common.cancel"));
    input().props.onChangeText("paid question");
    await screen.settle();
    expect(() => screen.press(t("chat.send"))).toThrow(/disabled/);

    server.over = false;
    server.refuseOptions = 503;
    ui.focus.forEach(run => run());
    await screen.settle();
    expect(() => screen.press(t("chat.send"))).toThrow(/disabled/);
    expect(screen.texts()).not.toContain(t("chat.modelLoadFailed"));

    server.refuseOptions = 0;
    ui.focus.forEach(run => run());
    await screen.settle();
    screen.press(t("chat.send"));
    await screen.settle();
    expect(last().body).toEqual({ prompt: "paid question", selection: PAIR, companyId: "co-1" });
  });

  it("a company chosen on another open chat counts on the one below it, and so does taking it away", async () => {
    open();
    const below = screen;
    const back = ui.focus.slice();
    open();
    await pickCompany();
    const above = screen;
    screen = below;
    back.forEach(run => run());
    await screen.settle();
    expect(screen.button(companyButton("Acme"))).toBeDefined();
    await ask("below");
    expect(last().body).toEqual({ prompt: "below", companyId: "co-1" });
    above.press(companyButton("Acme"));
    await above.settle();
    above.press(t("askCompany.none"));
    above.unmount();
    back.forEach(run => run());
    await screen.settle();
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
  });

  it("a company chosen on another open chat while a question is on its way counts as soon as the answer is there", async () => {
    open();
    const below = screen;
    const back = ui.focus.slice();
    let answer = () => {};
    server.slowQuestion = new Promise(resolve => { answer = resolve; });
    await ask("first");
    open();
    await pickCompany();
    const above = screen;
    screen = below;
    back.forEach(run => run());
    await screen.settle();
    answer();
    await screen.settle();
    await screen.settle();
    expect(screen.button(companyButton("Acme"))).toBeDefined();
    await ask("second");
    expect(last().body).toEqual({ prompt: "second", companyId: "co-1" });
    above.unmount();
  });

  it("coming back without a company, or before the choices were ever read, asks the server nothing", async () => {
    open();
    screen.press(modelButton());
    await screen.settle();
    const before = requests.length;
    ui.focus.forEach(run => run());
    await screen.settle();
    expect(requests).toHaveLength(before);
    await pickCompany();
    const picked = requests.length;
    ui.focus.forEach(run => run());
    await screen.settle();
    expect(requests).toHaveLength(picked);
  });

  it.each([false, true])("a company that is really gone is let go while conversations are on (between the check and the question: %s)", async late => {
    vi.stubEnv("EXPO_PUBLIC_CHAT_CONVERSATIONS", "1");
    open();
    await pickCompany();
    await ask("one");
    expect(last().body).toMatchObject({ companyId: "co-1", conversationId: server.conversation });
    if (late) server.goneAtQuestion = true; else server.gone = true;
    await ask("two");
    await screen.settle();
    expect(screen.texts()).toContain(t("askCompany.gone"));
    expect(input().props.value).toBe("two");
    expect(screen.button(companyButton(t("askCompany.none")))).toBeDefined();
    // The conversation is not the company's: it goes on.
    await ask("two");
    expect(last().body).toEqual({ prompt: "two", conversationId: server.conversation });
  });

  it("with the flag off there is no company control and the question is the one of before", async () => {
    vi.stubEnv("EXPO_PUBLIC_ASK_COMPANY", "");
    open();
    expect(screen.button(companyButton(t("askCompany.none")))).toBeUndefined();
    await ask("plain");
    expect(requests).toEqual([{ method: "POST", path: "/research/cascade", body: { prompt: "plain" } }]);
  });
});
