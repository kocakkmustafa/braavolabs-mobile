import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MAL-08: a question for one company, on the real chat screen with the real company and model pickers, api client, store
// and translations, EXPO_PUBLIC_ASK_COMPANY ON. The server is synthetic but keeps the platform rule: a named company
// binds the choices and, once its limit is reached, 402 SPEND_STOPPED. Not a device test and no live model.
const ui = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator"].map(n => [n, n])),
  Platform: { OS: "ios", select: (o: any) => o.ios }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) }, Alert: { alert: () => {} }, NativeModules: {},
  AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove: () => {} }) },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const router = { push: ui.push };
  return { useNavigation: () => ({ isFocused: () => true, addListener: () => () => {} }), useRouter: () => router };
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
vi.mock("../components/ValarChat", () => ({ ValarHeader: () => null, ValarStatusLine: () => null, ValarEmpty: () => null }));
vi.mock("../components/ReportOutput", () => ({ ReportOutputRow: () => null }));
vi.mock("../components/VoiceControls", () => ({ MicButton: () => null, SpeakButton: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import ChatScreen from "../app/chat/index";
import { setLocale, t } from "./i18n";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const PAIR = { provider: "SYNTHETIC", model: "paid" };
const LOCAL = { provider: "OLLAMA", model: "local" };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
/** `binds`: the server ties choices to a company (its switch is on). */
let server: { over: boolean; binds: boolean; gone: boolean };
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
  server = { over: false, binds: true, gone: false };
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "");
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ method: init.method ?? "GET", path, body });
    if (path === "/companies") return reply([{ id: "co-1", name: "Acme", status: "ACTIVE" }, { id: "co-9", name: "Old", status: "ARCHIVED" }]);
    if (server.gone && (path.includes("companyId=") || body?.companyId)) return reply({ error: "Company not found" }, 404);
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

  it("with the flag off there is no company control and the question is the one of before", async () => {
    vi.stubEnv("EXPO_PUBLIC_ASK_COMPANY", "");
    open();
    expect(screen.button(companyButton(t("askCompany.none")))).toBeUndefined();
    await ask("plain");
    expect(requests).toEqual([{ method: "POST", path: "/research/cascade", body: { prompt: "plain" } }]);
  });
});
