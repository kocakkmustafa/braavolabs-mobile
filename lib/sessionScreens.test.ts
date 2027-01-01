import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { URL } from "node:url";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatUsageLine, replyPrice, chatErrorText, toAssistantMessage } from "./chat";
import { chatMotion } from "./brandMotion";
import * as chatConversation from "./chatConversation";
import * as askCompany from "./askCompany";
import { initials } from "./format";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));

let client: typeof import("./api");
let app: typeof import("./store");
function cascadeAnswer(answer: string): Awaited<ReturnType<typeof client.api.cascade>> {
  return { answer, provider: "synthetic", model: "fixture", totalCostUsd: 0 };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
function signIn(owner: "A" | "B") {
  const state = app.useAppStore.getState();
  state.setAuth(owner, `tenant-${owner}`, { id: owner, email: `${owner}@example.invalid`, name: owner }, `refresh-${owner}`);
  state.setAiConsentAt(`consent-${owner}`);
  state.setChatMessages([{ id: owner, role: "assistant", text: `private-${owner}`, at: 1 }]);
}
function compile(path: string, name: string) {
  const source = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)!;
  const constants = source.statements.filter(node => ts.isVariableStatement(node) &&
    node.declarationList.declarations.some(declaration => declaration.name.getText(source) === "LOCALE_LABELS"));
  return ts.transpileModule([...constants, fn].map(node => node.getText(source)).join("\n"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element" },
  }).outputText;
}
const chatCode = compile("../app/chat/index.tsx", "ChatScreen");
const settingsCode = compile("./useDisclosureLink.ts", "useDisclosureLink") + "\n" + compile("../app/settings/index.tsx", "SettingsScreen");

// Existing source-screen tier: execute the ACTUAL component/event closures.
// Hooks/RN primitives are inert; all auth, consent and chat mutations use the
// real persisted Zustand store. This is source behavior, not native mounting.
function render(name: "ChatScreen" | "SettingsScreen") {
  const callbacks: Array<(...args: any[]) => Promise<void>> = [];
  const effects: Array<() => void> = [];
  const stateWrites: Array<{ slot: number; value: unknown }> = [];
  const values: unknown[] = [];
  const refs: Array<{ current: any }> = [];
  const cleanups: Array<() => void> = [];
  const replace = vi.fn();
  const alert = vi.fn();
  const revokeLogout = vi.fn();
  const openURL = vi.fn().mockResolvedValue(undefined);
  const openExternalUrl = vi.fn().mockResolvedValue(undefined);
  let slot = 0;
  let refSlot = 0;
  let blur = () => {};
  const navigation = { isFocused: () => true, addListener: (_event: string, listener: () => void) => {
    blur = listener;
    return () => { blur = () => {}; };
  } };
  const context = {
    useNavigation: () => navigation,
    exports: {} as Record<string, () => unknown>,
    element: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }),
    useTheme: () => ({ colors: new Proxy({}, { get: () => "#000" }), gradients: { brand: ["a", "b", "c"] } }),
    useKeptText: () => {}, useAuthGuard: () => ({ hydrated: true, token: "t" }), useDraftStartState: () => ({ pending: false, unconfirmed: false }),
    useT: () => (key: string) => key, useLocale: () => "en",
    useSafeAreaInsets: () => ({ bottom: 0 }),
    useRouter: () => ({ replace, push: vi.fn() }),
    useFocusEffect: () => undefined,
    useAppStore: Object.assign((select: (state: ReturnType<typeof app.useAppStore.getState>) => unknown) => select(app.useAppStore.getState()),
      { getState: app.useAppStore.getState }),
    getAuthSessionSnapshot: app.getAuthSessionSnapshot, isAuthSessionCurrent: app.isAuthSessionCurrent,
    useAppearanceStore: (select: (state: unknown) => unknown) => select({ preference: "system", setPreference: vi.fn() }),
    useState: (initial: unknown) => {
      const index = slot++;
      if (!(index in values)) values[index] = initial;
      return [values[index], (value: unknown) => { values[index] = value; stateWrites.push({ slot: index, value }); }];
    },
    useRef: (initial: unknown) => refs[refSlot++] ?? (refs[refSlot - 1] = { current: initial }),
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      effects.push(effect);
      if (deps.length === 0 || deps[0] === navigation) {
        const cleanup = effect();
        if (typeof cleanup === "function") cleanups.push(cleanup);
      }
    },
    useCallback: (callback: (...args: any[]) => Promise<void>) => { callbacks.push(callback); return callback; },
    requestAnimationFrame: vi.fn(), useKeyboardOpen: () => false,
    Haptics: { selectionAsync: vi.fn(), notificationAsync: vi.fn(), NotificationFeedbackType: { Warning: "warning" } },
    Platform: { OS: "ios" }, I18nManager: { isRTL: false }, Alert: { alert }, revokePushTokenThenLogout: revokeLogout,
    Linking: { openURL }, openExternalUrl,
    Constants: { expoConfig: { version: "1.0.4" } },
    api: client.api, ApiError: client.ApiError, OfflineBlockedError: client.OfflineBlockedError,
    MEMBER_PROVIDER_KEYS: false,
    scopeStopEnabled: () => false,
    telegramChannelEnabled: () => false,
    phoneProofEnabled: () => false, phoneKeyEnabled: () => false, connectPhoneText: () => null,
    externalAutomationEnabled: () => false,
    SessionChangedError: client.SessionChangedError, isCanonicalPaidPlan: client.isCanonicalPaidPlan,
    chatUsageLine, replyPrice, chatErrorText, toAssistantMessage, chatMotion, ...chatConversation, ...askCompany, initials,
    GrowingTextInput: "TextInput",
    ...Object.fromEntries(["DrawerHost", "KeyboardAvoidingView", "BackHeader", "View", "Text", "BrandMascot", "ScrollView",
      "ReportOutputRow", "ValarHeader", "NowButton", "ValarStatusLine", "ValarEmpty", "TextInput", "Pressable", "IconSend", "MeshBackground", "TrustedDevices", "EmailVerifyBanner", "GlassCard",
      "LinearGradient", "Icon", "Switch", "MoreRow", "Button", "AskModelPicker", "AskCompanyPicker", "ShareDraftControl", "DraftWorkflowStart", "DraftStartNotice", "MicButton", "SpeakButton"].map(value => [value, value])),
  };
  runInNewContext(name === "ChatScreen" ? chatCode : settingsCode, context);
  const rerender = () => {
    slot = 0; refSlot = 0; callbacks.length = 0; effects.length = 0;
    return context.exports.default();
  };
  rerender();
  return { blur: () => blur(), callbacks, stateWrites, effects, rerender, replace, alert, revokeLogout, openURL, openExternalUrl,
    unmount: () => cleanups.forEach(cleanup => cleanup()),
  };
}

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(text).join(" ");
  return value && typeof value === "object" && "children" in value ? text(value.children) : "";
}
function logoutButton(value: unknown): { onPress: () => void } | undefined {
  if (Array.isArray(value)) return value.map(logoutButton).find(Boolean);
  if (!value || typeof value !== "object" || !("children" in value)) return undefined;
  const node = value as { type: string; props: { onPress: () => void }; children: unknown[] };
  return node.type === "Button" && text(node) === "auth.signOut" ? node.props : logoutButton(node.children);
}
function settingsRow(value: unknown, title: string): { subtitle?: string; onPress: () => unknown } | undefined {
  if (Array.isArray(value)) return value.map(node => settingsRow(node, title)).find(Boolean);
  if (!value || typeof value !== "object" || !("children" in value)) return undefined;
  const node = value as { type: string; props: { title: string; subtitle?: string; onPress: () => unknown }; children: unknown[] };
  return node.type === "MoreRow" && node.props.title === title ? node.props : settingsRow(node.children, title);
}

beforeEach(async () => {
  vi.resetModules();
  client = await import("./api");
  app = await import("./store");
  await app.useAppStore.persist.rehydrate();
  signIn("A");
});
afterEach(() => {
  client.setApiRefreshHook(null);
  client.setAuthSessionAccessor?.(null);
  client.setOfflineModeAccessor(null);
  vi.restoreAllMocks();
});

describe("actual Chat and Settings closures keep their original session", () => {
  it("offers a single explicit dashboard retry without account or routing side effects", async () => {
    const screen = render("SettingsScreen");
    const before = app.useAppStore.getState();
    const row = settingsRow(screen.rerender(), "settings.openWeb")!;
    screen.openExternalUrl.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await Promise.all([row.onPress(), row.onPress()]);
    expect(screen.openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://app.braavolabs.com/dashboard");
    expect(screen.alert).toHaveBeenCalledExactlyOnceWith("settings.openWeb", "common.linkFailed", [
      { text: "common.cancel", style: "cancel" },
      { text: "common.retry", onPress: expect.any(Function) },
    ]);
    const retry = screen.alert.mock.calls[0][2][1].onPress;
    await retry();
    await retry();
    expect(screen.openExternalUrl).toHaveBeenCalledTimes(2);
    expect(screen.openExternalUrl.mock.calls[1]).toEqual(screen.openExternalUrl.mock.calls[0]);
    expect(screen.replace).not.toHaveBeenCalled();
    expect(app.useAppStore.getState()).toBe(before);
  });

  it.each(["blur", "login", "unmount"])("expires dashboard failures and callbacks on %s", async boundary => {
    const screen = render("SettingsScreen");
    const row = settingsRow(screen.rerender(), "settings.openWeb")!;
    const gate = deferred<boolean>();
    screen.openExternalUrl.mockReturnValueOnce(gate.promise);
    const pending = row.onPress();
    if (boundary === "blur") screen.blur();
    else if (boundary === "login") signIn("B");
    else screen.unmount();
    gate.resolve(false);
    await pending;
    await row.onPress();
    expect(screen.openExternalUrl).toHaveBeenCalledOnce();
    expect(screen.alert).not.toHaveBeenCalled();
  });

  it.each(["blur", "login", "unmount"])("retires a visible dashboard retry on %s", async boundary => {
    const screen = render("SettingsScreen");
    screen.openExternalUrl.mockResolvedValueOnce(false);
    await settingsRow(screen.rerender(), "settings.openWeb")!.onPress();
    const retry = screen.alert.mock.calls[0][2][1].onPress;
    if (boundary === "blur") screen.blur();
    else if (boundary === "login") signIn("B");
    else screen.unmount();
    await retry();
    expect(screen.openExternalUrl).toHaveBeenCalledOnce();
  });

  it("Help opens only the shared support mail draft without attaching account data", async () => {
    const screen = render("SettingsScreen");
    const before = app.useAppStore.getState();
    const row = settingsRow(screen.rerender(), "settings.helpSupport")!;
    expect(row.subtitle).toBe("support@yulalab.com");
    await row.onPress();
    expect(screen.openURL).toHaveBeenCalledExactlyOnceWith("mailto:support@yulalab.com");
    expect(screen.openExternalUrl).not.toHaveBeenCalled();
    expect(app.useAppStore.getState()).toBe(before);
  });

  it("Feedback opens a mail draft that names the app only, and keeps the address in sight without a mail app", async () => {
    const screen = render("SettingsScreen");
    const row = settingsRow(screen.rerender(), "settings.feedback")!;
    expect(row.subtitle).toBe("settings.feedbackHint");
    await row.onPress();
    const [url] = screen.openURL.mock.calls[0]!;
    expect(url).toMatch(/^mailto:support@yulalab\.com\?subject=[^&?#\s]+$/);
    expect(decodeURIComponent(url.split("subject=")[1]!)).toMatch(/^Braavolabs [0-9.]* ?(ios|android|web): settings\.feedback$/);
    screen.openURL.mockRejectedValueOnce(new Error("synthetic no mail handler"));
    await settingsRow(screen.rerender(), "settings.feedback")!.onPress();
    expect(screen.alert.mock.calls[0]!.slice(0, 2)).toEqual(["settings.feedback", "common.linkFailed\n\nsupport@yulalab.com"]);
  });

  it("a missing mail handler keeps the shared address visible and leaves the session intact", async () => {
    const screen = render("SettingsScreen");
    const before = app.useAppStore.getState();
    screen.openURL.mockRejectedValueOnce(new Error("synthetic no mail handler"));
    await settingsRow(screen.rerender(), "settings.helpSupport")!.onPress();
    expect(screen.alert).toHaveBeenCalledExactlyOnceWith("settings.helpSupport", "common.linkFailed\n\nsupport@yulalab.com", [
      { text: "common.cancel", style: "cancel" },
      { text: "common.retry", onPress: expect.any(Function) },
    ]);
    const retry = screen.alert.mock.calls[0][2][1].onPress;
    await retry();
    await retry();
    expect(screen.openURL.mock.calls).toEqual([["mailto:support@yulalab.com"], ["mailto:support@yulalab.com"]]);
    expect(screen.openExternalUrl).not.toHaveBeenCalled();
    expect(app.useAppStore.getState()).toBe(before);
  });

  it.each(["blur", "login", "unmount"])("drops delayed mail failures and duplicate taps on %s", async boundary => {
    const screen = render("SettingsScreen");
    const gate = deferred<void>();
    screen.openURL.mockReturnValueOnce(gate.promise);
    const row = settingsRow(screen.rerender(), "settings.helpSupport")!;
    const pending = Promise.all([row.onPress(), row.onPress()]);
    if (boundary === "blur") screen.blur();
    else if (boundary === "login") signIn("B");
    else screen.unmount();
    gate.reject(new Error("synthetic mail error"));
    await pending;
    expect(screen.alert).not.toHaveBeenCalled();
    expect(screen.openURL).toHaveBeenCalledOnce();
  });

  it("expires the mail retry after leaving Settings", async () => {
    const screen = render("SettingsScreen");
    screen.openURL.mockRejectedValueOnce(new Error("synthetic mail error"));
    await settingsRow(screen.rerender(), "settings.helpSupport")!.onPress();
    const retry = screen.alert.mock.calls[0][2][1].onPress;
    screen.blur();
    await retry();
    expect(screen.openURL).toHaveBeenCalledOnce();
  });

  it.each(["success", "failure"] as const)("drops stale A chat %s without appending to B or clearing B", async outcome => {
    const reply = deferred<Awaited<ReturnType<typeof client.api.cascade>>>();
    vi.spyOn(client.api, "cascade").mockImplementationOnce(() => reply.promise);
    const screen = render("ChatScreen");
    const pending = screen.callbacks[0]("private A question");
    expect(app.useAppStore.getState().chatMessages.at(-1)?.text).toBe("private A question");
    signIn("B");
    const writesAtBoundary = screen.stateWrites.length;
    if (outcome === "success") reply.resolve(cascadeAnswer("private A response"));
    else reply.reject(new client.ApiError(401, "old A expired"));
    await pending;
    expect(app.useAppStore.getState().token).toBe("B");
    expect(app.useAppStore.getState().chatMessages.map(message => message.text)).toEqual(["private-B"]);
    expect(screen.stateWrites).toHaveLength(writesAtBoundary);
  });

  it("retains normal current-session chat success and the same-frame single-dispatch latch", async () => {
    const reply = deferred<Awaited<ReturnType<typeof client.api.cascade>>>();
    const cascade = vi.spyOn(client.api, "cascade").mockImplementation(() => reply.promise);
    const screen = render("ChatScreen");
    const first = screen.callbacks[0]("current A question");
    await screen.callbacks[0]("duplicate tap");
    expect(cascade).toHaveBeenCalledTimes(1);
    reply.resolve(cascadeAnswer("current A response"));
    await first;
    expect(app.useAppStore.getState().chatMessages.map(message => message.text)).toEqual([
      "private-A", "current A question", "current A response",
    ]);
  });

  it("keeps B's active chat latch and busy state when A's old finally runs", async () => {
    const a = deferred<Awaited<ReturnType<typeof client.api.cascade>>>();
    const b = deferred<Awaited<ReturnType<typeof client.api.cascade>>>();
    const cascade = vi.spyOn(client.api, "cascade").mockImplementationOnce(() => a.promise).mockImplementationOnce(() => b.promise);
    const screen = render("ChatScreen");
    screen.effects.forEach(effect => effect());
    screen.rerender();
    const first = screen.callbacks[0]("A question");
    signIn("B");
    screen.rerender();
    screen.effects.forEach(effect => effect());
    screen.rerender();
    const second = screen.callbacks[0]("B question");
    const writesAtBoundary = screen.stateWrites.length;
    a.resolve(cascadeAnswer("private A response"));
    await first;
    expect(screen.stateWrites).toHaveLength(writesAtBoundary);
    await screen.callbacks[0]("duplicate B tap");
    expect(cascade).toHaveBeenCalledTimes(2);
    b.resolve(cascadeAnswer("B response"));
    await second;
    expect(app.useAppStore.getState().chatMessages.map(message => message.text)).toEqual(["private-B", "B question", "B response"]);
  });

  it("uses current consent before a stale closure can dispatch cloud chat", async () => {
    const cascade = vi.spyOn(client.api, "cascade");
    const screen = render("ChatScreen");
    app.useAppStore.getState().setAiConsentAt(null);
    await screen.callbacks[0]("must wait for consent");
    expect(cascade).not.toHaveBeenCalled();
    expect(app.useAppStore.getState().consentSheetVisible).toBe(true);
    expect(app.useAppStore.getState().chatMessages.map(message => message.text)).toEqual(["private-A"]);
  });

  it("drops stale A Settings 200 without overwriting B's persisted profile", async () => {
    const reply = deferred<Awaited<ReturnType<typeof client.api.me>>>();
    vi.spyOn(client.api, "me").mockImplementationOnce(() => reply.promise);
    const screen = render("SettingsScreen");
    const pending = screen.callbacks[0]();
    signIn("B");
    reply.resolve({ id: "A", email: "private-A@example.invalid", name: "private A name" } as Awaited<ReturnType<typeof client.api.me>>);
    await pending;
    expect(app.useAppStore.getState().user).toEqual({ id: "B", email: "B@example.invalid", name: "B" });
    expect(screen.stateWrites).toEqual([]);
  });

  it("still commits a current-session Settings profile", async () => {
    const me = { id: "A", email: "updated-A@example.invalid", name: "Updated A" } as Awaited<ReturnType<typeof client.api.me>>;
    vi.spyOn(client.api, "me").mockResolvedValueOnce(me);
    const screen = render("SettingsScreen");
    await screen.callbacks[0]();
    expect(app.useAppStore.getState().user).toEqual({ id: me.id, email: me.email, name: me.name });
    expect(screen.stateWrites).toEqual([{ slot: 0, value: me }]);
  });

  it("hides an already loaded A profile in the first B Settings render", async () => {
    const me = { id: "A", email: "private-A@example.invalid", name: "Private A Profile" } as Awaited<ReturnType<typeof client.api.me>>;
    vi.spyOn(client.api, "me").mockResolvedValueOnce(me);
    const screen = render("SettingsScreen");
    await screen.callbacks[0]();
    expect(text(screen.rerender())).toContain("Private A Profile");
    signIn("B");
    const rendered = text(screen.rerender());
    expect(rendered).toContain("B@example.invalid");
    expect(rendered).not.toContain("private-A@example.invalid");
    expect(rendered).not.toContain("Private A Profile");
  });

  it.each(["B login", "logout", "unmount"] as const)("an A logout dialog cannot clear auth or route after %s", async boundary => {
    const screen = render("SettingsScreen");
    logoutButton(screen.rerender())!.onPress();
    const confirm = screen.alert.mock.calls[0][2].find((choice: { style: string }) => choice.style === "destructive").onPress;
    if (boundary === "B login") signIn("B");
    else if (boundary === "logout") app.useAppStore.getState().clearAuth();
    else screen.unmount();
    const expected = app.useAppStore.getState();
    await confirm();
    expect(app.useAppStore.getState()).toEqual(expected);
    expect(screen.revokeLogout).not.toHaveBeenCalled();
    expect(screen.replace).not.toHaveBeenCalled();
  });

  it("a current logout confirm still starts cleanup before immediate local logout and routing", async () => {
    const screen = render("SettingsScreen");
    logoutButton(screen.rerender())!.onPress();
    expect(app.useAppStore.getState().token).toBe("A");
    const confirm = screen.alert.mock.calls[0][2].find((choice: { style: string }) => choice.style === "destructive").onPress;
    await confirm();
    expect(screen.revokeLogout).toHaveBeenCalledExactlyOnceWith("A");
    expect(app.useAppStore.getState().token).toBeNull();
    expect(screen.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
    expect(screen.revokeLogout.mock.invocationCallOrder[0]).toBeLessThan(screen.replace.mock.invocationCallOrder[0]);
  });

  it("an unmounted Settings consumer drops even a current-session resolved profile", async () => {
    const late = deferred<Awaited<ReturnType<typeof client.api.me>>>();
    vi.spyOn(client.api, "me").mockImplementationOnce(() => late.promise);
    const screen = render("SettingsScreen");
    const pending = screen.callbacks[0]();
    const expected = app.useAppStore.getState();
    screen.unmount();
    late.resolve({ id: "A", email: "updated-A@example.invalid", name: "Late A" } as Awaited<ReturnType<typeof client.api.me>>);
    await pending;
    expect(app.useAppStore.getState()).toEqual(expected);
    expect(screen.stateWrites).toEqual([]);
  });
});
