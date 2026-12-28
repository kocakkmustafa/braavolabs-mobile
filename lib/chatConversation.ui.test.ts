import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// EK1-04: a chat, its close and its total on the real chat screen with the real api client, store and translations,
// EXPO_PUBLIC_CHAT_CONVERSATIONS ON. The server is synthetic. Not a device test and no live model.
const native = vi.hoisted(() => ({ announce: vi.fn(), platform: { OS: "ios", select: (o: any) => o.ios } }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator"].map(n => [n, n])),
  Platform: native.platform, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) }, Alert: { alert: () => {} }, NativeModules: {}, Keyboard: { addListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { announceForAccessibility: native.announce, isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => ({
  useFocusEffect: () => {}, useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }), useRouter: () => ({ push: () => {} }),
}));
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useAuthGuard", () => ({ useAuthGuard: () => ({ hydrated: true, token: "t" }) }));
vi.mock("./useReducedMotion", () => ({ useReducedMotion: () => true }));
vi.mock("../components/DrawerHost", () => ({ DrawerHost: ({ children }: any) => children }));
vi.mock("../components/NowSheet", () => ({ NowButton: () => null }));
vi.mock("../components/ValarChat", () => ({ ValarHeader: () => null, ValarStatusLine: () => null, ValarEmpty: () => null }));
vi.mock("../components/ReportOutput", () => ({ ReportOutputRow: () => null }));
vi.mock("../components/VoiceControls", () => ({ MicButton: () => null, SpeakButton: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import ChatScreen from "../app/chat/index";
import { api } from "./api";
import { setLocale, t } from "./i18n";
import { refusalText } from "./refusalCopy";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
const matched = (id: string, calls: number) => ({ version: "conversation-usage.v1", conversationId: id, closed: true, status: "matched", final: true, openCalls: 0, totalMicroUsd: "12300", calls, cancelled: 0, tokens: null });
let server: { calls: number; unknown: boolean; closeFails: boolean; closedByServer: string | null; opened: string[]; refuse?: { status: number; body: unknown } };
let requests: { path: string; body: any }[];
let screen: ReturnType<typeof mountScreen>;

beforeEach(async () => {
  vi.stubEnv("EXPO_PUBLIC_CHAT_CONVERSATIONS", "1");
  vi.stubGlobal("requestAnimationFrame", () => 0);
  native.announce.mockReset();
  native.platform.OS = "ios";
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  useAppStore.getState().setAiConsentAt("2026-01-01T00:00:00Z");
  useAppStore.getState().setChatMessages([]);
  useAppStore.getState().setOfflineMode(false);
  server = { calls: 2, unknown: false, closeFails: false, closedByServer: null, opened: [ID, ID2] };
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "").replace(/\?once=[0-9a-f-]{36}$/, ""); // the id of one press: paidOnce.test.ts
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ path, body });
    if (path === "/research/conversations") return reply({ id: server.opened.shift() }, 201);
    const [, id, action] = /^\/research\/conversations\/([^/]+)\/(close|usage)$/.exec(path) ?? [];
    if (action === "close") return server.closeFails ? reply({ error: "unavailable" }, 500) : reply({ id, closed: true });
    if (action === "usage") return reply(server.unknown
      ? { version: "conversation-usage.v1", conversationId: id, closed: true, status: "unknown", reason: "call-open", openCalls: 1, totalMicroUsd: null, calls: null, tokens: null }
      : matched(id, server.calls));
    if (server.refuse) return reply(server.refuse.body, server.refuse.status);
    if (server.closedByServer && body?.conversationId === server.closedByServer) return reply({ error: "Conversation is closed" }, 409);
    return reply({ answer: "Synthetic answer", provider: "SYNTHETIC", model: "paid", totalCostUsd: 0.001, escalated: false, attempts: [] });
  }));
});
afterEach(() => { screen.unmount(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); setLocale("en", { persist: false }); });
const open = () => { screen = mountScreen(() => createElement(ChatScreen)); };
const input = () => screen.all().find(n => n.type === "TextInput")!;
const shown = () => screen.texts().join("\n");
async function ask(text: string) {
  input().props.onChangeText(text);
  screen.press(t("chat.send"));
  await screen.settle();
}
async function close() {
  screen.press(t("chat.convClose"));
  await screen.settle();
}

describe("Chat total on the chat screen", () => {
  it("sends in one conversation, closes it and shows the server total", async () => {
    open();
    await ask("first");
    await ask("second");
    expect(shown()).toContain(t("chat.totalUnknown"));
    expect(requests.filter(r => r.path === "/research/cascade").map(r => r.body.conversationId)).toEqual([ID, ID]);
    await close();
    expect(screen.texts()).toContain("Chat total: $0.0123 (2 calls)");
    // One total on the screen: the server's. The last reply's own price stays.
    expect(shown()).not.toContain(t("chat.totalUnknown"));
    expect(shown()).toContain("Last reply $0.001");
    expect(screen.button(t("chat.convClose"))).toBeUndefined();
    expect(native.announce).toHaveBeenCalledWith("Chat total: $0.0123 (2 calls)");
  });

  it.each([["en", 1, "Chat total: $0.0123 (1 call)"], ["de", 1, "Chat-Summe: $0.0123 (1 Aufruf)"], ["de", 3, "Chat-Summe: $0.0123 (3 Aufrufe)"],
    ["fr", 1, "Total du chat : $0.0123 (1 appel)"], ["es-419", 1, "Total del chat: $0.0123 (1 llamada)"], ["pt-BR", 1, "Total do chat: $0.0123 (1 chamada)"],
    ["it", 1, "Totale della chat: $0.0123 (1 chiamata)"], ["ar", 1, "إجمالي المحادثة: $0.0123 (استدعاء واحد)"], ["ar", 2, "إجمالي المحادثة: $0.0123 (استدعاءان)"],
    ["tr", 1, "Sohbet toplamı: $0.0123 (1 çağrı)"]] as const)("counts the calls in %s: %i", async (locale, calls, line) => {
    setLocale(locale, { persist: false });
    server.calls = calls;
    open();
    await ask("first");
    await close();
    expect(screen.texts()).toContain(line);
  });

  it("an unknown total says so without promising it later", async () => {
    server.unknown = true;
    open();
    await ask("first");
    await close();
    expect(screen.texts()).toContain("Chat total: unknown. The cost could not be confirmed.");
    expect(shown()).not.toContain(t("chat.totalUnknown"));
    await ask("the next chat");
    expect(shown()).toContain(t("chat.totalUnknown"));
    expect(native.announce).toHaveBeenCalledWith(t("chat.convUnknown"));
  });

  it("a failed close is said, announced each time and can be tried again", async () => {
    server.closeFails = true;
    open();
    await ask("first");
    await close();
    expect(screen.texts()).toContain(t("chat.convFailed"));
    expect(shown()).toContain(t("chat.totalUnknown"));
    await close();
    expect(native.announce.mock.calls).toEqual([[t("chat.convFailed")], [t("chat.convFailed")]]);
  });

  it.each([
    [422, { error: "Synthetic limit", errorReason: { code: "MONTH_LIMIT_REACHED", params: {} } }, () => refusalText("monthLimit")],
    [422, { error: "Synthetic new reason", errorReason: { code: "A_LATER_CODE", params: {} } }, () => "Synthetic new reason"],
    [409, { error: "Synthetic stop", code: "SCOPE_STOPPED", errorReason: { code: "SCOPE_STOPPED", params: {} } }, () => refusalText("globalStop")],
  ])("a question refused with %i says why and is sent once", async (status, body, said) => {
    server.refuse = { status, body };
    open();
    await ask("first");
    expect(shown()).toContain(said());
    expect(requests.filter(r => r.path === "/research/cascade")).toHaveLength(1);
  });

  const STOP = { error: "Synthetic stop", code: "SCOPE_STOPPED", errorReason: { code: "SCOPE_STOPPED", params: { mayHaveCost: 1 } } };
  it("a Stop after a paid answer: the answer is handed over with its mark, the reason stands last, nothing is asked again", async () => {
    server.refuse = { status: 409, body: { ...STOP, stoppedAnswer: { text: "The earlier answer", provider: "SYNTHETIC", model: "small" } } };
    open();
    await ask("first");
    const saved = useAppStore.getState().chatMessages;
    expect(saved.map(m => m.role)).toEqual(["user", "assistant", "error"]);
    expect(saved[1]).toMatchObject({ text: "The earlier answer", meta: "SYNTHETIC · small", stopped: true });
    const texts = screen.texts(), mark = texts.indexOf(`${refusalText("stoppedAnswer")}\n${refusalText("stoppedAnswerNote")}`);
    expect(mark).toBeGreaterThan(-1);
    expect(texts.indexOf("The earlier answer")).toBeGreaterThan(mark);
    expect(shown()).toContain(refusalText("paidBefore"));
    expect(shown()).not.toContain("Last reply");
    expect(input().props.value).toBe("");
    expect(requests.filter(r => r.path === "/research/cascade")).toHaveLength(1);
  });

  it("a further model that failed after a paid answer: the same, but nothing says that somebody stopped it", async () => {
    server.refuse = { status: 500, body: { error: "A further model failed", stoppedAnswer: { text: "The earlier answer", provider: "SYNTHETIC", model: "small", failed: true } } };
    open();
    await ask("first");
    const saved = useAppStore.getState().chatMessages;
    expect(saved.map(m => m.role)).toEqual(["user", "assistant", "error"]);
    expect(saved[1]).toMatchObject({ text: "The earlier answer", stopped: true, failed: true });
    const texts = screen.texts(), mark = texts.indexOf(`${refusalText("stoppedAnswer")}\n${refusalText("failedAnswerNote")}`);
    expect(mark).toBeGreaterThan(-1);
    expect(texts.indexOf("The earlier answer")).toBeGreaterThan(mark);
    expect(shown()).toContain(refusalText("outcomeUnknown"));
    expect(shown()).not.toContain(refusalText("stoppedAnswerNote"));
    expect(shown()).not.toContain("Last reply");
    expect(input().props.value).toBe("");
    expect(requests.filter(r => r.path === "/research/cascade")).toHaveLength(1);
  });

  it.each([["an older server", {}], ["an odd value", { stoppedAnswer: { text: 5 } }], ["an empty one", { stoppedAnswer: { text: " " } }], ["null", { stoppedAnswer: null }]])(
    "a Stop without an answer (%s) shows the reason alone", async (_, extra) => {
      server.refuse = { status: 409, body: { ...STOP, ...extra } };
      open();
      await ask("first");
      expect(useAppStore.getState().chatMessages.map(m => m.role)).toEqual(["user", "error"]);
      expect(shown()).not.toContain(refusalText("stoppedAnswer"));
      // Nobody got an answer: the question comes back, as before.
      expect(input().props.value).toBe("first");
    });

  it("a refusal with 422 keeps the conversation for the next question", async () => {
    server.refuse = { status: 422, body: { error: "Synthetic limit", errorReason: { code: "MONTH_LIMIT_REACHED", params: {} } } };
    open();
    await ask("first");
    server.refuse = undefined;
    await ask("second");
    expect(requests.filter(r => r.path === "/research/cascade").map(r => r.body.conversationId)).toEqual([ID, ID]);
  });

  it("Android leaves the announcement to the live region", async () => {
    native.platform.OS = "android";
    open();
    await ask("first");
    await close();
    const line = screen.all().find(n => n.props.accessibilityLiveRegion === "polite");
    expect(line).toBeDefined();
    expect(native.announce).not.toHaveBeenCalled();
  });

  it("offline mode says that the chat is not closed and its total not known", async () => {
    open();
    await ask("first");
    useAppStore.getState().setOfflineMode(true);
    await close();
    expect(screen.texts()).toContain(t("chat.convOffline"));
    expect(native.announce).toHaveBeenCalledWith(t("chat.convOffline"));
    expect(screen.texts()).not.toContain(t("chat.errOfflineBlocked"));
    expect(shown()).not.toContain(t("chat.totalUnknown"));
    expect(screen.texts()).not.toContain(t("chat.convFailed"));
    expect(requests.some(r => r.path.endsWith("/close"))).toBe(false);
    expect(screen.button(t("chat.convClose"))).toBeDefined();
  });

  const PART = "Chat total: $0.0123 (2 calls)\nNot every message above is counted in this total.";

  it("messages from before a restart are not in the total, and it says so", async () => {
    useAppStore.getState().setChatMessages([{ id: "u1", role: "user", text: "yesterday", at: 1 }, { id: "a2", role: "assistant", text: "answer", at: 2 }]);
    open();
    await ask("first");
    await close();
    expect(screen.texts()).toContain(PART);
    expect(native.announce).toHaveBeenCalledWith(PART);
    expect(shown()).not.toContain(t("chat.totalUnknown"));
  });

  it("messages that come under a total already shown, from another chat screen, are seen as well", async () => {
    open();
    await ask("first");
    await close();
    expect(screen.texts()).toContain("Chat total: $0.0123 (2 calls)");
    const now = useAppStore.getState().chatMessages;
    useAppStore.getState().setChatMessages([...now, { id: "u9", role: "user", text: "on the other screen", at: 9 }, { id: "a9", role: "assistant", text: "answer", at: 10 }]);
    await screen.settle();
    expect(screen.texts()).toContain(PART);
  });

  it("an answer whose question fell off the list is seen as well, an old error line is not", async () => {
    useAppStore.getState().setChatMessages([{ id: "e1", role: "error", text: "no connection", at: 1 }]);
    open();
    await ask("first");
    await close();
    expect(screen.texts()).toContain("Chat total: $0.0123 (2 calls)");
    screen.unmount();
    useAppStore.getState().setChatMessages([{ id: "a2", role: "assistant", text: "answer", at: 2 }]);
    open();
    await ask("second");
    await close();
    expect(screen.texts()).toContain(PART);
  });

  it("a first question that went without an id, and a chat closed earlier, are not in the total", async () => {
    server.opened = [undefined as unknown as string, ID, ID2];
    open();
    await ask("without an id");
    await ask("with one");
    expect(requests.filter(r => r.path === "/research/cascade").map(r => r.body.conversationId)).toEqual([undefined, ID]);
    await close();
    expect(screen.texts()).toContain(PART);
    useAppStore.getState().setChatMessages([]);
    await ask("alone");
    await close();
    expect(screen.texts()).toContain("Chat total: $0.0123 (2 calls)");
    await ask("one more after a close");
    expect(shown()).toContain(t("chat.totalUnknown"));
  });

  it("a conversation the server closed meanwhile gives the typed question back and the next send opens a new one", async () => {
    open();
    await ask("first");
    server.closedByServer = ID;
    await ask("after a week");
    expect(screen.texts()).toContain(t("chat.errGeneric"));
    expect(input().props.value).toBe("after a week");
    screen.press(t("chat.send"));
    await screen.settle();
    expect(requests.at(-1)!.body).toEqual({ prompt: "after a week", conversationId: ID2 });
  });

  it("the first tap with the keyboard open reaches the close control", async () => {
    open();
    await ask("first");
    const scroll = screen.all().find(n => n.type === "ScrollView")!;
    expect(scroll.props.keyboardShouldPersistTaps).toBe("handled");
  });

  it("the total is brought into view when it appears, not before", async () => {
    const frame = vi.fn(() => 0);
    vi.stubGlobal("requestAnimationFrame", frame);
    open();
    await ask("first");
    const before = frame.mock.calls.length;
    await close();
    expect(screen.texts()).toContain("Chat total: $0.0123 (2 calls)");
    expect(frame.mock.calls.length).toBe(before + 1);
  });
});

it("words and thread of the chat come back when the same account signs in after the server ended its session", async () => {
  const enter = (user: string) => useAppStore.getState().setAuth(randomUUID(), `tenant-${user}`, { id: user, email: `${user}@example.invalid`, name: user }, randomUUID());
  // The root draws every screen anew for each session.
  screen = mountScreen(() => createElement(ChatScreen, { key: useAppStore.getState().sessionGeneration } as object));
  enter("A");
  useAppStore.getState().setAiConsentAt("2026-01-01T00:00:00Z");
  await ask("first");
  const thread = useAppStore.getState().chatMessages;
  input().props.onChangeText("half a question");
  screen.all();
  vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "ended" }, 401)));
  await api.me(useAppStore.getState().token!).catch(() => {});
  expect(useAppStore.getState().token).toBeNull();
  expect(input().props.value).toBe("");
  enter("B");
  expect(input().props.value).toBe("");
  expect(shown()).not.toContain("first");
  enter("A");
  // B signed in between: nothing of A is left on the phone.
  expect(input().props.value).toBe("");
  useAppStore.getState().setChatMessages(thread);
  input().props.onChangeText("half a question");
  screen.all();
  await api.me(useAppStore.getState().token!).catch(() => {});
  enter("A");
  screen.all();
  expect(input().props.value).toBe("half a question");
  expect(shown()).toContain("first");
});
