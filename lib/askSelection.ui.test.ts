import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { setImmediate as nextTurn } from "node:timers/promises";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatUsageLine, replyPrice, chatErrorText, toAssistantMessage, toStoppedMessage } from "./chat";
import { chatMotion } from "./brandMotion";
import * as chatConversation from "./chatConversation";
import * as askCompany from "./askCompany";
import { connectPhoneText, setHeldPhoneKey } from "./phoneProofCopy";
import { knownRefusal } from "./refusal";
import { refusalText } from "./refusalCopy";
vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));

type Props = Record<string, any>;
type Node = { type: string; props: Props; children: unknown[] };
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("children" in value)) return [];
  const node = value as Node;
  return [node, ...node.children.flatMap(nodes)];
}
function compile(path: string, name: string) {
  const file = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = file.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
  return ts.transpileModule(fn.getText(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText + `\n${name};`;
}
const chatCode = compile("../app/chat/index.tsx", "ChatScreen");
const pickerCode = compile("../components/AskModelPicker.tsx", "AskModelPicker");

// Actual component JSX and closures, controlled hooks/native nodes, real
// Zustand owner/store and real apiFetch with a synthetic fetch boundary.
// This is not React Native mounting, a mail/device test or live inference.
function component(code: string, context: Props) {
  const values: unknown[] = [], refs: Array<{ current: unknown }> = [];
  const effects: Array<{ deps: unknown[]; cleanup?: () => void }> = [];
  let stateIndex = 0, refIndex = 0, effectIndex = 0;
  let pending: Array<() => void> = [];
  const writes: unknown[] = [];
  const fn = runInNewContext(code, {
    exports: {}, element: (type: string, props: Props | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useState: (initial: unknown) => {
      const slot = stateIndex++;
      if (!(slot in values)) values[slot] = typeof initial === "function" ? initial() : initial;
      return [values[slot], (next: unknown) => { values[slot] = typeof next === "function" ? next(values[slot]) : next; writes.push({ slot, value: values[slot] }); }];
    },
    useRef: (initial: unknown) => refs[refIndex++] ??= { current: initial },
    useCallback: (fn: unknown) => fn,
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const slot = effectIndex++, old = effects[slot];
      if (!old || deps.some((dep, index) => !Object.is(dep, old.deps[index]))) {
        pending.push(() => { old?.cleanup?.(); const cleanup = effect(); effects[slot] = { deps, cleanup: typeof cleanup === "function" ? cleanup : undefined }; });
      }
    },
    ...context,
  }) as (props?: Props) => Node;
  const render = (props?: Props) => { stateIndex = 0; refIndex = 0; effectIndex = 0; pending = []; return fn(props); };
  return { render, writes, flush: () => { const batch = pending; pending = []; batch.forEach(effect => effect()); }, unmount: () => effects.forEach(effect => effect.cleanup?.()) };
}

let client: typeof import("./api"), app: typeof import("./store"), selection: typeof import("./askSelection");
let fetcher: ReturnType<typeof vi.fn>;
const pairA = { provider: "SYNTHETIC_A", model: "same-model" };
const pairB = { provider: "SYNTHETIC_B", model: "same-model" };
const options = [{ ...pairA, reasoningEfforts: [] }, { ...pairB, reasoningEfforts: ["low", "high"] }];
const response = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const metadata = (items = options) => response({ selectionContract: "exact-single-v1", selections: items });
const answer = (choice: Props = pairB) => response({ answer: "Synthetic selected answer", provider: choice.provider, model: choice.model, totalCostUsd: 0.001,
  selection: choice, attempts: [{ provider: choice.provider, model: choice.model }], escalated: false });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(ok => { resolve = ok; }); return { promise, resolve }; }
function signIn(owner: "A" | "B") {
  app.useAppStore.getState().setAuth(owner, `tenant-${owner}`, { id: owner, email: `${owner}@example.invalid`, name: owner });
  app.useAppStore.getState().setAiConsentAt(`consent-${owner}`);
}
beforeEach(async () => {
  vi.resetModules(); client = await import("./api"); app = await import("./store"); selection = await import("./askSelection");
  await app.useAppStore.persist.rehydrate(); signIn("A");
  fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
});
afterEach(() => { client.setApiRefreshHook(null); client.setAuthSessionAccessor(null); client.setOfflineModeAccessor(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function fixture() {
  const nativeNames = ["View", "Text", "Pressable", "ScrollView", "TextInput", "KeyboardAvoidingView", "DrawerHost", "BackHeader", "BrandMascot", "ValarHeader", "NowButton", "ValarStatusLine", "ValarEmpty", "ReportOutputRow", "IconSend", "AskModelPicker", "AskCompanyPicker", "Modal", "ActivityIndicator", "Button", "ShareDraftControl", "DraftWorkflowStart", "DraftStartNotice", "MicButton", "SpeakButton"];
  const context = {
    ...Object.fromEntries(nativeNames.map(name => [name, name])), GrowingTextInput: "TextInput", ...selection, AbortController,
    useTheme: () => ({ colors: new Proxy({}, { get: () => "#112233" }) }), useT: () => (key: string) => key, useLocale: () => "en", useAuthGuard: () => ({ hydrated: true, token: "t" }),
    useReducedMotion: () => true, useDraftStartState: () => ({ pending: false, unconfirmed: false }),
    useKeptText: () => {}, useSafeAreaInsets: () => ({ bottom: 0 }), useKeyboardOpen: () => false, Platform: { OS: "ios" },
    useAppStore: Object.assign((select: (state: ReturnType<typeof app.useAppStore.getState>) => unknown) => select(app.useAppStore.getState()), { getState: app.useAppStore.getState }),
    getAuthSessionSnapshot: app.getAuthSessionSnapshot, isAuthSessionCurrent: app.isAuthSessionCurrent,
    api: client.api, ApiError: client.ApiError, OfflineBlockedError: client.OfflineBlockedError, SessionChangedError: client.SessionChangedError,
    chatUsageLine, replyPrice, chatErrorText, connectPhoneText, knownRefusal, refusalText, toAssistantMessage, toStoppedMessage, chatMotion, ...chatConversation, ...askCompany, requestAnimationFrame: vi.fn(), Haptics: { selectionAsync: vi.fn() },
  };
  const screen = component(chatCode, context);
  const render = () => { screen.render(); screen.flush(); return screen.render(); };
  const pickerProps = () => nodes(render()).find(n => n.type === "AskModelPicker")!.props;
  let picker = component(pickerCode, context), pickerOwner = app.useAppStore.getState().sessionGeneration;
  const pickerTree = () => {
    const props = pickerProps();
    if (pickerOwner !== props.key) { picker = component(pickerCode, context); pickerOwner = props.key; }
    return picker.render(props);
  };
  const choose = (pair: Props) => nodes(pickerTree()).find(n => n.type === "Pressable" && n.props.accessibilityLabel === `${pair.provider} · ${pair.model}`)!.props.onPress();
  const button = (label: string) => nodes(pickerTree()).find(n => n.type === "Button" && n.children.includes(label))!;
  const open = () => { nodes(pickerTree()).find(n => n.type === "Pressable" && n.props.accessibilityRole === "button")!.props.onPress(); };
  const input = () => nodes(render()).find(n => n.type === "TextInput")!;
  const sendButton = () => nodes(render()).find(n => n.type === "Pressable" && n.props.accessibilityLabel === "chat.send")!;
  const setDraft = (text: string) => input().props.onChangeText(text);
  const send = async (text: string) => { setDraft(text); sendButton().props.onPress(); await nextTurn(); };
  render();
  return { render, firstRender: screen.render, flushEffects: screen.flush, pickerProps, pickerTree, open, choose, button, input, sendButton, setDraft, send,
    apply: () => button("chat.modelApply").props.onPress(), cancel: () => button("common.cancel").props.onPress(), unmount: screen.unmount, writes: screen.writes,
    prepare: async (pair = pairB) => { fetcher.mockResolvedValueOnce(metadata()); open(); await nextTurn(); choose(pair); button("chat.modelApply").props.onPress(); },
  };
}

describe("actual Ask model picker and source flows", () => {
  it.each([[null, "Not sent: this phone must be connected first."], ["own", "digest.err.generic"]] as const)(
    "names a request refused for want of a proof by what this phone holds (%s)", async (held, words) => {
      vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "1");
      setHeldPhoneKey(() => held);
      const f = fixture();
      fetcher.mockResolvedValueOnce(response({ error: "x", code: "CALLER_IDENTITY_REQUIRED" }, 403));
      await f.send("question");
      expect(app.useAppStore.getState().chatMessages.at(-1)).toMatchObject({ role: "error", text: expect.stringContaining(words) });
      setHeldPhoneKey(() => null);
      vi.unstubAllEnvs();
    });

  it("preserves the disabled send state and a 48-point touch target", () => {
    const f = fixture(), button = f.sendButton();
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState.disabled).toBe(true);
    expect(button.props.style).toMatchObject({width:48,height:48});
  });
  it("keeps Automatic default and displays the actual automatic result model", async () => {
    const f = fixture();
    expect(f.pickerProps().selection).toBeNull(); expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(response({ answer: "automatic answer", provider: "ACTUAL_AUTO", model: "actual-auto-model", totalCostUsd: 0 }));
    await f.send("question");
    expect(String(fetcher.mock.calls[0][0])).toMatch(/\/research\/cascade\?once=[0-9a-f-]{36}$/);
    expect(app.useAppStore.getState().chatMessages.at(-1)).toMatchObject({ role: "assistant", meta: "ACTUAL_AUTO · actual-auto-model · $0" });
  });

  it("does not label a successful answer with missing cost as a free request", async () => {
    const f = fixture();
    fetcher.mockResolvedValueOnce(response({ answer: "answer", provider: "ACTUAL_AUTO", model: "actual-auto-model" }));
    await f.send("question");
    expect(app.useAppStore.getState().chatMessages.at(-1)).toMatchObject({ role: "assistant", meta: "ACTUAL_AUTO · actual-auto-model · —" });
  });

  it("shows metadata loading, then applies the exact provider/model/advertised effort", async () => {
    const f = fixture(), pending = deferred<ReturnType<typeof response>>();
    fetcher.mockImplementationOnce(() => pending.promise); f.open();
    expect(f.pickerProps().status).toBe("loading");
    expect(nodes(f.pickerTree()).some(n => n.type === "ActivityIndicator")).toBe(true);
    pending.resolve(metadata()); await nextTurn(); f.choose(pairB);
    const levels = nodes(f.pickerTree()).filter(n => n.type === "Pressable").map(n => n.props.accessibilityLabel);
    expect(levels).toContain("chat.modelEffort.high"); expect(levels).not.toContain("chat.modelEffort.medium");
    nodes(f.pickerTree()).find(n => n.props.accessibilityLabel === "chat.modelEffort.high")!.props.onPress(); f.apply();
    const chosen = { ...pairB, reasoningEffort: "high" };
    expect(f.pickerProps().selection).toEqual(chosen);
    fetcher.mockResolvedValueOnce(answer(chosen)); await f.send("selected question");
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ prompt: "selected question", selection: chosen });
    expect(String(fetcher.mock.calls[1][0])).toMatch(/\/cascade\/selected\?once=[0-9a-f-]{36}$/);
    expect(app.useAppStore.getState().chatMessages.at(-1)).toMatchObject({ role: "assistant", meta: "SYNTHETIC_B · same-model · $0.0010" });
  });

  it("Cancel discards draft choice; cancelling a refresh keeps an already applied choice", async () => {
    const f = fixture(); fetcher.mockResolvedValueOnce(metadata()); f.open(); await nextTurn(); f.choose(pairB); f.cancel();
    expect(f.pickerProps().selection).toBeNull(); expect(nodes(f.pickerTree()).find(n => n.type === "Modal")!.props.visible).toBe(false);
    await f.prepare();
    const pending = deferred<ReturnType<typeof response>>(); fetcher.mockImplementationOnce(() => pending.promise); f.open();
    const signal = fetcher.mock.calls.at(-1)![1].signal as AbortSignal;
    nodes(f.pickerTree()).find(n => n.props.accessibilityLabel === "chat.modelAutomatic")!.props.onPress(); f.cancel();
    expect(signal.aborted).toBe(true); expect(f.pickerProps().selection).toEqual(pairB);
    pending.resolve(metadata([])); await nextTurn();
    expect(f.pickerProps().options).toHaveLength(2); expect(fetcher.mock.calls.filter(([, init]) => init.method === "POST")).toHaveLength(0);
  });

  it.each(["empty", "unsupported", "access", "invalid-contract"] as const)("%s metadata leaves an explicit Automatic option", async mode => {
    const f = fixture();
    fetcher.mockResolvedValueOnce(mode === "empty" ? metadata([]) : mode === "unsupported" ? response({ error: "old server" }, 404)
      : mode === "access" ? response({ error: "private diagnostic" }, 403) : response({ selectionContract: "unknown", selections: [] }));
    f.open(); await nextTurn();
    expect(f.pickerProps().status).toBe(mode === "empty" ? "ready" : mode === "access" ? "error" : "unsupported");
    expect(f.pickerProps().selection).toBeNull();
    expect(f.button("chat.modelApply").props.disabled).toBe(false); f.apply();
    fetcher.mockResolvedValueOnce(response({ answer: "automatic", provider: "AUTO", model: "actual", totalCostUsd: 0 })); await f.send("question");
    expect(String(fetcher.mock.calls[1][0])).toMatch(/\/cascade\?once=[0-9a-f-]{36}$/);
  });

  it("metadata retry recovers without inference and an old cancelled page cannot replace it", async () => {
    const f = fixture(); fetcher.mockRejectedValueOnce(new TypeError("disconnect")); f.open(); await nextTurn();
    expect(f.pickerProps().status).toBe("error");
    fetcher.mockResolvedValueOnce(metadata()); f.button("common.retry").props.onPress(); await nextTurn();
    expect(f.pickerProps().status).toBe("ready"); expect(f.pickerProps().options).toHaveLength(2);
    expect(fetcher.mock.calls.every(([, init]) => !init.method || init.method === "GET")).toBe(true);
  });

  it("selected 400 preserves prompt/choice and re-discovers revoked options without automatic inference", async () => {
    const f = fixture(); await f.prepare();
    fetcher.mockResolvedValueOnce(response({ error: "unavailable pair" }, 400)).mockResolvedValueOnce(metadata([]));
    await f.send("keep my question");
    expect(f.input().props.value).toBe("keep my question"); expect(f.pickerProps().selection).toEqual(pairB);
    expect(f.sendButton().props.disabled).toBe(true);
    expect(app.useAppStore.getState().chatMessages.at(-1)).toMatchObject({ role: "error", text: "chat.modelStale" });
    expect(fetcher.mock.calls.filter(([url]) => /\/cascade\?once=[0-9a-f-]{36}$/.test(String(url)))).toHaveLength(0);
    f.pickerProps().onApply(null); fetcher.mockResolvedValueOnce(response({ answer: "explicit automatic", provider: "AUTO", model: "actual", totalCostUsd: 0 })); await f.send("keep my question");
    expect(fetcher.mock.calls.filter(([url]) => /\/cascade\?once=[0-9a-f-]{36}$/.test(String(url)))).toHaveLength(1);
  });

  it("selected 404 keeps the choice unsupported until the user explicitly chooses Automatic", async () => {
    const f = fixture(); await f.prepare(); fetcher.mockResolvedValueOnce(response({ error: "old server" }, 404)); await f.send("keep this");
    expect(f.pickerProps().selection).toEqual(pairB); expect(f.pickerProps().status).toBe("unsupported"); expect(f.input().props.value).toBe("keep this");
    expect(app.useAppStore.getState().chatMessages.at(-1)?.text).toBe("chat.modelUnsupported");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("re-discovers options with the refreshed token after selected 401, refresh, 400", async () => {
    const f = fixture(); await f.prepare();
    const generation = app.useAppStore.getState().sessionGeneration;
    client.setApiRefreshHook(async () => { app.useAppStore.setState({ token: "A-refreshed" }); return "A-refreshed"; });
    fetcher.mockResolvedValueOnce(response({ error: "expired" }, 401))
      .mockResolvedValueOnce(response({ error: "unavailable" }, 400)).mockResolvedValueOnce(metadata([]));
    await f.send("keep after refresh");
    expect(app.useAppStore.getState().sessionGeneration).toBe(generation);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(String(fetcher.mock.calls[3][0])).toMatch(/\/cascade\/options$/);
    expect(fetcher.mock.calls[3][1].headers.Authorization).toBe("Bearer A-refreshed");
    expect(f.pickerProps().options).toEqual([]); expect(f.pickerProps().selection).toEqual(pairB);
    expect(f.sendButton().props.disabled).toBe(true);
  });

  it("a protocol mismatch is an error, never a selected success or automatic retry", async () => {
    const f = fixture(); await f.prepare(); fetcher.mockResolvedValueOnce(response({ answer: "wrong model", provider: "OTHER", model: pairB.model, totalCostUsd: 1, selection: pairB, attempts: [pairB], escalated: false }));
    await f.send("question");
    expect(app.useAppStore.getState().chatMessages.at(-1)).toMatchObject({ role: "error", text: "chat.modelProtocol" });
    expect(f.input().props.value).toBe("question"); expect(f.pickerProps().selection).toEqual(pairB); expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("manual retry uses the same selected path and never overwrites a newly typed draft", async () => {
    const f = fixture(); await f.prepare(); const pending = deferred<ReturnType<typeof response>>(); fetcher.mockImplementationOnce(() => pending.promise);
    await f.send("first question"); f.setDraft("new unsent question"); pending.resolve(response({ error: "synthetic failure" }, 503)); await nextTurn();
    expect(f.input().props.value).toBe("new unsent question");
    fetcher.mockResolvedValueOnce(answer()); await f.send("first question");
    expect(fetcher.mock.calls.slice(1).every(([url]) => /\/cascade\/selected\?once=[0-9a-f-]{36}$/.test(String(url)))).toBe(true);
  });

  it("selected same-frame duplicate taps dispatch once; consent and offline gates still apply", async () => {
    const f = fixture(); await f.prepare(); app.useAppStore.getState().setAiConsentAt(null);
    await f.send("consent required"); expect(fetcher).toHaveBeenCalledTimes(1);
    app.useAppStore.getState().setAiConsentAt("consent"); app.useAppStore.getState().setOfflineMode(true);
    await f.send("blocked"); expect(fetcher).toHaveBeenCalledTimes(1); expect(f.input().props.value).toBe("blocked");
    app.useAppStore.getState().setOfflineMode(false);
    const pending = deferred<ReturnType<typeof response>>(); fetcher.mockImplementationOnce(() => pending.promise);
    f.setDraft("one selected request"); const press = f.sendButton().props.onPress; press(); press();
    expect(fetcher).toHaveBeenCalledTimes(2); pending.resolve(answer()); await nextTurn();
  });

  it("an old metadata response cannot populate the first new-owner render", async () => {
    const f = fixture(), pending = deferred<ReturnType<typeof response>>(); fetcher.mockImplementationOnce(() => pending.promise); f.open();
    signIn("B");
    const first = nodes(f.firstRender()).find(n => n.type === "AskModelPicker")!;
    expect(first.props.selection).toBeNull(); expect(first.props.options).toEqual([]);
    f.flushEffects(); pending.resolve(metadata()); await nextTurn();
    expect(f.pickerProps().options).toEqual([]);
  });

  it("late selected results are discarded after owner change and metadata reads abort on unmount", async () => {
    const f = fixture(); await f.prepare(); const pending = deferred<ReturnType<typeof response>>(); fetcher.mockImplementationOnce(() => pending.promise);
    await f.send("A private question"); signIn("B"); f.render(); pending.resolve(answer()); await nextTurn();
    expect(app.useAppStore.getState().chatMessages).toEqual([]); expect(f.pickerProps().selection).toBeNull();
    const page = deferred<ReturnType<typeof response>>(); fetcher.mockImplementationOnce(() => page.promise); f.open();
    const signal = fetcher.mock.calls.at(-1)![1].signal as AbortSignal;
    f.unmount(); const count = f.writes.length; page.resolve(metadata()); await nextTurn();
    expect(signal.aborted).toBe(true); expect(f.writes).toHaveLength(count);
  });

  it("a stale same-token callback cannot send or apply after re-login", async () => {
    const f = fixture(); await f.prepare(); f.setDraft("old handler");
    const oldSend = f.sendButton().props.onPress, oldApply = f.pickerProps().onApply;
    signIn("A"); f.render();
    oldSend(); await nextTurn();
    expect(oldApply(null)).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects an overlong prompt locally rather than calling it a stale model", async () => {
    const f = fixture(); await f.prepare(); await f.send("x".repeat(4001));
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(nodes(f.render()).some(n => n.children.includes("chat.promptTooLong"))).toBe(true);
    expect(f.pickerProps().selection).toEqual(pairB);
  });
});

it("SOH-02 offers only the latest reply, preserves edited drafts and never sends on transfer", () => {
  app.useAppStore.getState().setChatMessages([
    { id: "a", role: "assistant", text: "older", at: 1 },
    { id: "b", role: "assistant", text: "latest", at: 2 },
  ]);
  const f = fixture();
  const entries = () => nodes(f.render()).filter(n => n.type === "SpeakButton" && n.props.handsFree);
  expect(entries()).toHaveLength(1);
  const latest = entries()[0];
  expect(latest.props.text).toBe("latest");
  latest.props.handsFree.onDraft("reviewed");
  expect(f.input().props.value).toBe("reviewed");
  expect(entries()).toHaveLength(0);
  f.setDraft("edited");
  latest.props.handsFree.onDraft("late");
  expect(f.input().props.value).toBe("edited");
  signIn("B");
  f.render();
  latest.props.handsFree.onDraft("private");
  expect(f.input().props.value).toBe("");
  expect(fetcher).not.toHaveBeenCalled();
});

describe("SOH-02 manual car screen", () => {
  async function car() {
    const { createHandsFree } = await import("./handsFree");
    const nav = { isFocused: () => true, addListener: () => () => {} };
    const code = compile("../components/HandsFree.tsx", "HandsFree").replaceAll("useLayoutEffect(", "useEffect(");
    const ui = component(code, {
      React: { Fragment: "Fragment" }, Text: "Text", View: "View", Modal: "Modal", Pressable: "Pressable", ScrollView: "ScrollView",
      useTheme: () => ({ colors: {} }), useT: () => (key: string) => key, useLocale: () => "en",
      useSafeAreaInsets: () => ({ top: 0, bottom: 0 }), useNavigation: () => nav,
      AppState: { currentState: "active", addEventListener: () => ({ remove: vi.fn() }) },
      getAuthSessionSnapshot: app.getAuthSessionSnapshot, isAuthSessionCurrent: app.isAuthSessionCurrent,
      useAppStore: app.useAppStore, createHandsFree,
    });
    const events: Record<string, (event?: unknown) => void> = {};
    const mic = {
      requestPermissionsAsync: vi.fn(async () => ({ granted: true })),
      isRecognitionAvailable: () => true, supportsOnDeviceRecognition: () => true,
      addListener: (key: string, fn: () => void) => { events[key] = fn; return { remove: () => { delete events[key]; } }; },
      start: vi.fn(), abort: vi.fn(() => events.end?.()),
    };
    const speech = { speak: vi.fn(), stop: vi.fn() };
    const props = { generation: app.getAuthSessionSnapshot().generation, onDraft: vi.fn(), text: "Private answer", speech, mic };
    const render = () => { const tree = ui.render(props); ui.flush(); return nodes(tree); };
    const press = (key: string) => render().find(n => n.type === "Pressable" &&
      nodes(n).some(c => c.children.includes(key)))!.props.onPress();
    const visible = () => render().filter(n => n.type === "Modal").flatMap(nodes).flatMap(n => n.children).filter(c => typeof c === "string");
    press("voice.car");
    return { ...props, press, visible, events, ui };
  }
  it("keeps both texts hidden until parked review, and transfers only on demand", async () => {
    const c = await car();
    expect(c.mic.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(c.visible()).not.toContain(c.text);
    c.press("voice.beginTurn"); await nextTurn();
    expect(c.visible()).not.toContain(c.text);
    c.speech.speak.mock.calls[0][1].onDone();
    expect(c.visible()).toContain("voice.stopTurn");
    c.events.result({ isFinal: true, results: [{ transcript: "Private draft" }] });
    c.events.end();
    expect(c.visible()).not.toContain("Private draft");
    expect(c.visible()).not.toContain("voice.applyDraft");
    c.press("voice.parkReview");
    expect(c.visible()).toContain("Private draft");
    expect(c.onDraft).not.toHaveBeenCalled();
    c.press("voice.applyDraft");
    expect(c.onDraft).toHaveBeenCalledExactlyOnceWith("Private draft");
    expect(fetcher).not.toHaveBeenCalled();
    c.ui.unmount();
  });

  it("stops playback and never listens after cancellation", async () => {
    const c = await car();
    c.press("voice.beginTurn"); await nextTurn();
    c.press("voice.stopTurn");
    c.speech.speak.mock.calls[0][1].onDone();
    expect(c.speech.stop).toHaveBeenCalledOnce();
    expect(c.mic.start).not.toHaveBeenCalled();
    expect(c.onDraft).not.toHaveBeenCalled();
    expect(c.visible()).toEqual([]);
    c.ui.unmount();
  });
});

it("MOB-13 imports only into an empty chat draft and never posts or overwrites", () => {
  const f = fixture();
  const control = () => nodes(f.render()).find(n => n.type === "ShareDraftControl");
  const receive = control()!.props.apply;
  receive("reviewed");
  expect(f.input().props.value).toBe("reviewed");
  expect(control()).toBeUndefined();
  f.setDraft("  ");
  receive("late");
  expect(f.input().props.value).toBe("  ");
  signIn("B");
  f.render();
  receive("other account");
  expect(f.input().props.value).toBe("");
  expect(fetcher).not.toHaveBeenCalled();
});
