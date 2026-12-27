import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// MOB-13: the real chat screen with the real ShareDraftControl and DraftWorkflowStart, SHARE_DRAFT ON, through receive,
// import, choice and start. Real store, api client, translations and templateLaunch; the native draft module and the
// network are synthetic. Not a device test: the Share extension and the App Group are not part of it.
const ui = vi.hoisted(() => {
  const blur = new Set<() => void>();
  return { os: "ios", keyboard: new Map<string, Set<() => void>>(), dismiss: vi.fn(), focused: true, push: vi.fn(), alert: vi.fn(), blur, port: { arm: vi.fn(), take: vi.fn(), cancel: vi.fn() } };
});
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator"].map(n => [n, n])),
  Platform: { get OS() { return ui.os; }, select: (o: any) => o[ui.os] },
  Keyboard: { dismiss: ui.dismiss, addListener: (name: string, cb: () => void) => {
    const set = ui.keyboard.get(name) ?? new Set();
    ui.keyboard.set(name, set.add(cb));
    return { remove: () => set.delete(cb) };
  } }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) }, Alert: { alert: ui.alert },
  NativeModules: { BraavoShareDraft: ui.port }, useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const navigation = { isFocused: () => ui.focused, addListener: (_: string, cb: () => void) => { ui.blur.add(cb); return () => ui.blur.delete(cb); } };
  const router = { push: ui.push };
  return { useNavigation: () => navigation, useRouter: () => router };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("react-native-svg", () => ({ Svg: "Svg", Path: "Path" }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 48 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));
vi.mock("./useAuthGuard", () => ({ useAuthGuard: () => ({ hydrated: true, token: "t" }) }));
vi.mock("./shareDraft", async original => ({ ...await original<typeof import("./shareDraft")>(), SHARE_DRAFT: true }));
// Neighbours with no part in this path.
vi.mock("../components/DrawerHost", () => ({ DrawerHost: ({ children }: any) => children }));
vi.mock("../components/NowSheet", () => ({ NowButton: () => null }));
vi.mock("../components/ValarChat", () => ({ ValarHeader: () => null, ValarStatusLine: () => null, ValarEmpty: () => null }));
vi.mock("../components/ReportOutput", () => ({ ReportOutputRow: () => null }));
vi.mock("../components/VoiceControls", () => ({ MicButton: () => null, SpeakButton: () => null }));
vi.mock("../components/AskModelPicker", () => ({ AskModelPicker: () => null }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));

import ChatScreen from "../app/chat/index";
import { setLocale, SUPPORTED_LOCALES, t } from "./i18n";
import { claimDraftStart, draftStartState, settleDraftStart } from "./draftStart";
import { mountScreen } from "./screenMount";
import { useAppStore } from "./store";

const SHARED = "Summarise the supplier offer";
const PIPE = { id: "pipe-1", companyId: "co-1", name: "Offer review", description: null, steps: [{}], createdAt: "2026-01-01T00:00:00Z" };
const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });
let server: { companies: unknown; list: unknown; fresh: unknown; run: () => unknown };
let requests: { method: string; path: string; body: any }[];
let screen: ReturnType<typeof mountScreen>;

const posts = () => requests.filter(r => r.method === "POST");
const byId = (id: string) => screen.all().some(n => n.props.testID === id);
const input = () => screen.all().find(n => n.type === "TextInput")!;
const type = (text: string) => { input().props.onChangeText(text); screen.all(); };

beforeEach(async () => {
  await useAppStore.persist.rehydrate();
  setLocale("en", { persist: false });
  ui.focused = true;
  ui.os = "ios"; ui.keyboard.clear(); ui.dismiss.mockReset();
  ui.push.mockReset(); ui.alert.mockReset(); ui.blur.clear();
  ui.port.arm.mockReset(); ui.port.take.mockReset(); ui.port.cancel.mockReset();
  useAppStore.getState().setAuth("token-A", "tenant-A", { id: "A", email: "a@example.invalid", name: "A" });
  useAppStore.getState().setAiConsentAt("2026-01-01T00:00:00Z");
  useAppStore.getState().setChatMessages([]);
  server = { companies: [{ id: "co-1", name: "First" }, { id: "co-2", name: "Second" }], list: [PIPE], fresh: { ...PIPE, company: { status: "ACTIVE" } }, run: () => reply({ id: "run-1", pipelineId: "pipe-1", workspaceId: "co-1" }, 201) };
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).replace(/^.*\/api\/v1/, "").replace(/\?once=[0-9a-f-]{36}$/, ""); // the id of one press: paidOnce.test.ts
    const method = init.method ?? "GET";
    requests.push({ method, path, body: init.body ? JSON.parse(init.body) : undefined });
    if (method === "POST" && path === "/pipelines/pipe-1/run") return server.run();
    if (path === "/companies") return server.companies ? reply(server.companies) : reply({ error: "down" }, 500);
    if (path === "/pipelines") return reply(server.list);
    if (path === "/pipelines/pipe-1") return server.fresh ? reply(server.fresh) : reply({ error: "down" }, 500);
    return reply({ error: "unexpected" }, 500);
  }));
  screen = mountScreen(() => createElement(ChatScreen));
});
afterEach(() => { screen.unmount(); setLocale("en", { persist: false }); vi.unstubAllGlobals(); });

function importShared(text = SHARED) {
  screen.press(t("chat.shareArm"));
  ui.port.arm.mock.calls.at(-1)![0]("one-use");
  screen.press(t("chat.shareImport"));
  ui.port.take.mock.calls.at(-1)![1](text);
}
async function choose() {
  screen.press(t("chat.startWorkflow"));
  await screen.settle();
  screen.press(PIPE.name);
}

/** Starts, and leaves the POST unanswered. The returned call loses the answer. */
async function startUnanswered() {
  let lose = () => {};
  server.run = () => new Promise((_, reject) => { lose = () => reject(new TypeError("Network request failed")); });
  importShared();
  await choose();
  screen.press(t("chat.startNow"));
  await screen.settle();
  expect(posts()).toHaveLength(1);
  return async () => { lose(); await screen.settle(); };
}
const remount = () => { screen.unmount(); screen = mountScreen(() => createElement(ChatScreen)); };

it("a workflow that runs on a computer is not started with a text (KOD-02)", async () => {
  vi.stubEnv("EXPO_PUBLIC_COMPUTER_TARGET", "1");
  try {
    server.fresh = { ...PIPE, company: { status: "ACTIVE" }, computerTask: true };
    importShared();
    await choose();
    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(posts()).toHaveLength(0);
    expect(screen.texts()).toContain(t("codeTask.startThere"));
  } finally { vi.unstubAllEnvs(); }
});

describe("open keyboard", () => {
  // Both platforms since the look of 2026-12-23: on the iPhone, too, the text box went under the keyboard at larger text.
  it.each(["android", "ios"])("%s: opening the list closes the keyboard; with it open again the control scrolls as a whole, Cancel on top", async os => {
    screen.unmount(); // The import is iOS only, so the control stands alone here.
    ui.os = os;
    const { DraftWorkflowStart } = await import("../components/DraftWorkflowStart");
    screen = mountScreen(() => createElement(DraftWorkflowStart, { text: SHARED, onStarted: () => {} }));
    screen.press(t("chat.startWorkflow"));
    expect(ui.dismiss).toHaveBeenCalledOnce();
    await screen.settle();
    const lists = () => screen.all().filter(n => n.type === "ScrollView").map(n => n.props.style);
    expect(lists()).toEqual([{ flexGrow: 0, flexShrink: 1, maxHeight: undefined }, { maxHeight: 220 }]);
    ui.keyboard.get("keyboardDidShow")!.forEach(cb => cb());
    expect(lists()).toEqual([{ flexGrow: 0, flexShrink: 1, maxHeight: 176 }]);
    const words = screen.texts();
    expect(words.indexOf(t("common.cancel"))).toBeGreaterThan(-1);
    expect(words.indexOf(t("common.cancel"))).toBeLessThan(words.indexOf(PIPE.name));
    expect(screen.button(PIPE.name)).toBeDefined();
    ui.keyboard.get("keyboardDidHide")!.forEach(cb => cb());
    expect(lists()).toHaveLength(2);
    // The last step: beside the keyboard the name stands first, then Start and Cancel, then the sentence.
    screen.press(PIPE.name);
    const sentence = t("chat.startConfirm", { name: PIPE.name });
    const order = () => [PIPE.name, t("chat.startNow"), t("common.cancel"), sentence].map(line => screen.texts().indexOf(line));
    expect(order()[3]).toBeLessThan(order()[1]);
    ui.keyboard.get("keyboardDidShow")!.forEach(cb => cb());
    expect(order()[0]).toBeGreaterThan(-1);
    expect(order()).toEqual([...order()].sort((a, b) => a - b));
    expect(screen.button(t("chat.startNow"))).toBeDefined();
  });

  it.each(["android", "ios"])("on %s: which part of the composer gives way to the text box", os => {
    screen.unmount();
    ui.os = os;
    screen = mountScreen(() => createElement(ChatScreen));
    const holdsInput = (n: any): boolean => n.type === "TextInput" || (n.children ?? []).some(holdsInput);
    const page = screen.all().find(n => n.type === "KeyboardAvoidingView")!.children as any[];
    const composer = page.find(holdsInput);
    expect(composer.props.style.flexShrink).toBe(1);
    expect(page.find(n => n.type === "ScrollView").props.style?.flexBasis).toBe(0);
    expect(composer.children.find(holdsInput).props.style.flexShrink).toBeUndefined();
    expect(composer.props.style.paddingBottom).toBe(48);
    ui.keyboard.get("keyboardDidShow")?.forEach(cb => cb());
    // The keyboard covers the navigation bar.
    const open = (screen.all().find(n => n.type === "KeyboardAvoidingView")!.children as any[]).find(holdsInput);
    expect(open.props.style.paddingBottom).toBe(14);
  });

  it("the choices for a question make room only while a start is being chosen beside the keyboard", async () => {
    const hidden = () => screen.all().some(n => n.props.style?.display === "none");
    importShared();
    ui.keyboard.get("keyboardDidShow")!.forEach(cb => cb());
    expect(hidden()).toBe(false);
    screen.press(t("chat.startWorkflow"));
    await screen.settle();
    expect(hidden()).toBe(true);
    ui.keyboard.get("keyboardDidHide")!.forEach(cb => cb());
    expect(hidden()).toBe(false);
    ui.keyboard.get("keyboardDidShow")!.forEach(cb => cb());
    screen.press(t("common.cancel"));
    expect(hidden()).toBe(false);
  });
});

describe("a start on its way outlives its control, SHARE_DRAFT on", () => {
  it("leaving the chat: the lost answer is told where the person is, and again in the chat", async () => {
    const lose = await startUnanswered();
    remount(); // Left through the drawer or back, and opened again.
    ui.focused = false;
    await lose();
    expect(ui.alert).toHaveBeenCalledExactlyOnceWith(t("common.error"), t("chat.startUnconfirmed"));
    ui.focused = true;
    remount();
    expect(input().props.value).toBe("");
    expect(screen.texts()).toContain(t("chat.startUnconfirmed"));
    const notice = () => screen.all().find(n => n.props.testID === "draft-start-unconfirmed")!;
    // It gives way to the text box beside an open keyboard.
    expect([notice().type, notice().props.style]).toEqual(["ScrollView", { flexGrow: 0, flexShrink: 1 }]);
    screen.press(t("workflows.recentRuns"));
    expect(ui.push).toHaveBeenCalledExactlyOnceWith("/(tabs)/workflows");
    expect(screen.texts()).not.toContain(t("chat.startUnconfirmed"));
  });

  it("Send and the text box are closed while a start is on its way, and open again after it", async () => {
    const lose = await startUnanswered();
    expect(() => screen.press(t("chat.send"))).toThrow("disabled");
    expect(input().props.editable).toBe(false);
    await lose();
    expect(screen.button(t("chat.send"))!.props.disabled).toBe(false);
    expect(input().props.editable).toBe(true);
    expect(input().props.value).toBe(SHARED);
    expect(screen.texts()).toContain(t("chat.startUnconfirmed"));
  });

  it.each([["one space", " "], ["over 4000 characters", "x".repeat(4001)]])("the draft becomes %s and comes back: the new control cannot start a second run", async (_name, value) => {
    const lose = await startUnanswered();
    type(value);
    expect(byId("draft-workflow-start")).toBe(false);
    type(SHARED);
    expect(byId("draft-workflow-start")).toBe(true);
    expect(screen.button(t("chat.startWorkflow"))).toBeUndefined();
    expect(() => screen.press(t("common.loading"))).toThrow("disabled");
    screen.button(t("common.loading"))!.props.onPress(); // Even a tap that gets through does nothing.
    await screen.settle();
    expect(requests.filter(r => r.path === "/pipelines")).toHaveLength(1);
    await lose();
    expect(posts()).toHaveLength(1);
    expect(ui.alert).toHaveBeenCalledOnce();
    expect(screen.texts()).toContain(t("chat.startUnconfirmed"));
  });

  it("another account sees neither the pending start nor its warning", async () => {
    const lose = await startUnanswered();
    useAppStore.getState().setAuth("token-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    expect(input().props.editable).toBe(true);
    await lose();
    expect(ui.alert).not.toHaveBeenCalled();
    expect(screen.texts()).not.toContain(t("chat.startUnconfirmed"));
  });

  it("a retry that is never sent keeps the earlier warning; a clearly refused and an acknowledged one end it", async () => {
    const warned = () => screen.texts().includes(t("chat.startUnconfirmed"));
    const retry = async () => { screen.press(t("chat.startNow")); await screen.settle(); };
    const lose = await startUnanswered();
    await lose();
    expect(warned()).toBe(true);
    const fresh = server.fresh;
    server.fresh = { ...PIPE, company: { status: "PAUSED" } }; // Launch block.
    await retry();
    expect(posts()).toHaveLength(1);
    expect(warned()).toBe(true);
    server.fresh = null; // The check itself fails.
    await retry();
    expect(posts()).toHaveLength(1);
    expect(warned()).toBe(true);
    server.fresh = fresh;
    useAppStore.getState().setOfflineMode(true); // Offline block, cloud run declined.
    ui.alert.mockImplementationOnce((_title: string, _body: string, buttons: any[]) => buttons[0].onPress());
    await retry();
    useAppStore.getState().setOfflineMode(false);
    expect(ui.alert).toHaveBeenCalledOnce();
    expect(posts()).toHaveLength(1);
    expect(warned()).toBe(true);
    server.run = () => reply({ error: "conflict" }, 409);
    await retry();
    expect(posts()).toHaveLength(2);
    expect(warned()).toBe(false);
  });

  it("an acknowledged retry ends the earlier warning", async () => {
    const run = server.run;
    const lose = await startUnanswered();
    await lose();
    server.run = run;
    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(ui.push).toHaveBeenCalledExactlyOnceWith("/runs/run-1");
    expect(screen.texts()).not.toContain(t("chat.startUnconfirmed"));
  });

  it("a start that succeeds after the person has left is told once, with the way to the run", async () => {
    let answer = () => {};
    const run = server.run;
    server.run = () => new Promise(resolve => { answer = () => resolve(run()); });
    importShared();
    await choose();
    screen.press(t("chat.startNow"));
    await screen.settle();
    remount();
    ui.focused = false;
    answer();
    await screen.settle();
    expect(ui.push).not.toHaveBeenCalled(); // No screen changes by itself.
    expect(ui.alert).toHaveBeenCalledOnce();
    const [title, body, buttons] = ui.alert.mock.calls[0];
    expect([title, body]).toEqual([PIPE.name, t("chat.startedAway")]);
    buttons.find((b: any) => b.text === t("approvals.openDetails")).onPress();
    expect(ui.push).toHaveBeenCalledExactlyOnceWith("/runs/run-1");
  });

  it("one claim per session; a late end of an old session changes nothing", () => {
    expect(claimDraftStart(901)).toBe(true);
    expect(claimDraftStart(901)).toBe(false);
    expect(claimDraftStart(902)).toBe(true);
    settleDraftStart(901, "unconfirmed");
    expect(draftStartState(902)).toMatchObject({ pending: true, unconfirmed: false });
    expect(draftStartState(901)).toMatchObject({ pending: false, unconfirmed: false });
    settleDraftStart(902, "not-sent");
  });
});

describe("shared draft to an explicit workflow start, SHARE_DRAFT on", () => {
  it("receive, import, choose, start: one run with the shared text, after the last tap only", async () => {
    expect(screen.button(t("chat.startWorkflow"))).toBeUndefined();
    importShared();
    expect(ui.port.take.mock.calls[0][0]).toBe("one-use");
    expect(input().props.value).toBe(SHARED);
    expect(screen.button(t("chat.shareArm"))).toBeUndefined();
    await screen.settle();
    expect(requests).toEqual([]); // The import alone asks the network for nothing.

    await choose();
    expect(screen.texts()).toContain(t("chat.startConfirm", { name: PIPE.name }));
    await screen.settle();
    expect(posts()).toEqual([]); // Choosing is not starting.

    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(requests.map(r => `${r.method} ${r.path}`)).toEqual(["GET /pipelines", "GET /companies", "GET /pipelines/pipe-1", "POST /pipelines/pipe-1/run"]);
    expect(posts()[0].body).toEqual({ input: { source: "mobile/share-draft", untrustedGoal: SHARED } });
    expect(ui.push).toHaveBeenCalledExactlyOnceWith("/runs/run-1");
    expect(input().props.value).toBe("");
    expect(screen.button(t("chat.startWorkflow"))).toBeUndefined();
  });

  it("a second tap while starting does not start twice", async () => {
    importShared();
    await choose();
    const tap = screen.button(t("chat.startNow"))!.props.onPress;
    tap(); tap();
    await screen.settle();
    expect(posts()).toHaveLength(1);
  });

  it("starts with the text on screen after an edit", async () => {
    importShared();
    await choose();
    type("Edited text");
    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(posts()[0].body.input.untrustedGoal).toBe("Edited text");
  });

  it("text changed between the tap and the send starts nothing", async () => {
    importShared();
    await choose();
    screen.button(t("chat.startNow"))!.props.onPress();
    type("Something else");
    await screen.settle();
    expect(posts()).toEqual([]);
    expect(input().props.value).toBe("Something else");
  });

  it("typed text, and new text after the shared draft was emptied, offer no start", () => {
    type("typed by hand");
    expect(screen.button(t("chat.startWorkflow"))).toBeUndefined();
    type("");
    importShared();
    expect(screen.button(t("chat.startWorkflow"))).toBeDefined();
    type("");
    screen.all();
    type("typed by hand");
    expect(screen.button(t("chat.startWorkflow"))).toBeUndefined();
  });

  it.each([
    ["paused company", { ...PIPE, company: { status: "PAUSED" } }, "workflowDetail.companyPaused"],
    ["another company", { ...PIPE, companyId: "co-2", company: { status: "ACTIVE" } }, "workflowDetail.companyUnavailable"],
  ])("the fresh check of templateLaunch blocks the start: %s", async (_name, fresh, key) => {
    server.fresh = fresh;
    importShared();
    await choose();
    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(posts()).toEqual([]);
    expect(screen.texts()).toContain(t(key));
    expect(input().props.value).toBe(SHARED);
  });

  it("an unreadable acknowledgement is an error, is not sent again and keeps the draft", async () => {
    server.run = () => reply({ id: "run-1", pipelineId: "other" }, 201);
    importShared();
    await choose();
    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(posts()).toHaveLength(1);
    expect(ui.push).not.toHaveBeenCalled();
    expect(input().props.value).toBe(SHARED);
    expect(screen.texts()).toContain(t("chat.startUnconfirmed"));
  });

  it("a reply lost after leaving the screen warns before a second start", async () => {
    let lose = () => {};
    server.run = () => new Promise((_, reject) => { lose = () => reject(new TypeError("Network request failed")); });
    importShared();
    await choose();
    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(posts()).toHaveLength(1);
    [...ui.blur].forEach(cb => cb());
    screen.all();
    expect(screen.button(t("chat.startWorkflow"))).toBeUndefined(); // Still busy, not ready for another start.
    lose();
    await screen.settle();
    expect(screen.texts()).toContain(t("chat.startUnconfirmed"));
    expect(posts()).toHaveLength(1);
    expect(ui.push).not.toHaveBeenCalled();
  });

  it("a clear refusal is not called unconfirmed", async () => {
    server.run = () => reply({ error: "conflict" }, 409);
    importShared();
    await choose();
    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(screen.texts()).toContain(t("workflowDetail.companyConflict"));
    expect(screen.texts()).not.toContain(t("chat.startUnconfirmed"));
  });

  it.each([["fails", null], ["misses one", [{ id: "co-1", name: "First" }]]])("several companies and a company read that %s: the error, no list", async (_name, companies) => {
    server.companies = companies;
    server.list = [PIPE, { ...PIPE, id: "pipe-2", companyId: "co-2" }];
    importShared();
    screen.press(t("chat.startWorkflow"));
    await screen.settle();
    expect(screen.texts()).not.toContain(t("chat.startPick"));
    expect(screen.all().some(n => n.props.accessibilityRole === "alert")).toBe(true);
    expect(screen.button(t("chat.startWorkflow"))).toBeDefined();
  });

  it("workflows of several companies carry the company name", async () => {
    server.list = [PIPE, { ...PIPE, id: "pipe-2", companyId: "co-2" }];
    importShared();
    screen.press(t("chat.startWorkflow"));
    await screen.settle();
    expect(screen.button("Offer review · First")).toBeDefined();
    screen.press("Offer review · Second");
    expect(screen.texts()).toContain(t("chat.startConfirm", { name: "Offer review · Second" }));
  });

  it("without AI consent the consent sheet opens and nothing is sent", async () => {
    importShared();
    await choose();
    useAppStore.getState().setAiConsentAt(null);
    screen.press(t("chat.startNow"));
    await screen.settle();
    expect(useAppStore.getState().consentSheetVisible).toBe(true);
    expect(posts()).toEqual([]);
  });

  it("leaving the screen retires the choice and a start still being checked", async () => {
    importShared();
    await choose();
    screen.button(t("chat.startNow"))!.props.onPress();
    [...ui.blur].forEach(cb => cb()); // Away and back before the check answers.
    await screen.settle();
    expect(posts()).toEqual([]);
    expect(screen.button(t("chat.startNow"))).toBeUndefined();
    expect(screen.button(t("chat.startWorkflow"))).toBeDefined();
  });

  it("another account sees neither the draft nor the start", async () => {
    importShared();
    await choose();
    const late = screen.button(t("chat.startNow"))!.props.onPress;
    useAppStore.getState().setAuth("token-B", "tenant-B", { id: "B", email: "b@example.invalid", name: "B" });
    late();
    await screen.settle();
    expect(posts().filter(r => r.path.endsWith("/run"))).toEqual([]);
    expect(input().props.value).toBe("");
    expect(screen.button(t("chat.startWorkflow"))).toBeUndefined();
  });
});

it.each(SUPPORTED_LOCALES)("%s has the six start texts, translated", locale => {
  const keys = ["chat.startWorkflow", "chat.startPick", "chat.startConfirm", "chat.startNow", "chat.startUnconfirmed", "chat.startedAway"];
  setLocale("en", { persist: false });
  const en = keys.map(k => t(k));
  setLocale(locale, { persist: false });
  keys.forEach((k, i) => {
    expect(t(k)).not.toBe(k);
    if (locale !== "en") expect(t(k)).not.toBe(en[i]);
  });
  expect(t("chat.startConfirm", { name: "Offer review" })).toContain("Offer review");
});
