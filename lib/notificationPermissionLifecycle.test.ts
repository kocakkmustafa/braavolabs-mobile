/** Actual source closures and real store/API/helpers. All native/network boundaries are synthetic. */
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { URL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";

const native = vi.hoisted(() => ({
  setNotificationHandler: vi.fn(),
  setNotificationChannelAsync: vi.fn().mockResolvedValue(null),
  getNotificationChannelAsync: vi.fn().mockResolvedValue(null),
  getPermissionsAsync: vi.fn().mockResolvedValue({ status: "granted" }),
  requestPermissionsAsync: vi.fn().mockResolvedValue({ status: "granted" }),
  getExpoPushTokenAsync: vi.fn().mockResolvedValue({ data: "ExponentPushToken[synthetic]" }),
  addNotificationResponseReceivedListener: vi.fn((_listener: (response: unknown) => void) => ({ remove: vi.fn() })),
  getLastNotificationResponseAsync: vi.fn().mockResolvedValue(null),
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
}));
vi.mock("expo-notifications", () => native);
vi.mock("expo-device", () => ({ isDevice: true, deviceName: "Synthetic Phone", osVersion: "synthetic" }));
vi.mock("expo-constants", () => ({ default: { expoConfig: { extra: { eas: { projectId: "synthetic-project" } } } } }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("./i18n", () => ({ t: (key: string) => key }));
vi.mock("./observability", () => ({ captureException: vi.fn() }));
const secureItems = vi.hoisted(() => new Map<string, string>());
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn(async (key: string) => secureItems.get(key) ?? null),
  setItem: vi.fn(async (key: string, value: string) => { secureItems.set(key, value); }),
} }));

let app: typeof import("./store");
let client: typeof import("./api");
let helpers: typeof import("./notifications");
let fetchSpy: ReturnType<typeof vi.fn>;
let testLocale: import("./localeRegistry").Locale = "en";
type Element = { type: string; props: Record<string, any>; children: unknown[] };
type Effect = { deps: unknown[]; setup: () => void | (() => void); cleanup?: () => void };

function compile(path: string, name: string) {
  const source = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = source.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name ||
    ts.isVariableStatement(node) && node.declarationList.declarations.some(value => value.name.getText(source) === "CHANNELS"));
  expect(declarations.some(node => ts.isFunctionDeclaration(node) && node.name?.text === name)).toBe(true);
  return ts.transpileModule(declarations.map(node => node.getText(source)).join("\n"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element",
  } }).outputText;
}
const code = {
  usePushNotifications: compile("./usePushNotifications.ts", "usePushNotifications"),
  NotificationsSettings: compile("../app/settings/notifications.tsx", "NotificationsSettings"),
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const flush = () => new Promise<void>(done => setTimeout(done, 0));
let signInCount = 0;
function jwt(label: string, sid?: string) {
  const pushSessionId = sid ?? `00000000-0000-4000-8000-${String(++signInCount).padStart(12, "0")}`;
  return `synthetic.${Buffer.from(JSON.stringify({ label, pushSessionId })).toString("base64url")}.synthetic`;
}
function rotate() {
  const claims = JSON.parse(Buffer.from(app.useAppStore.getState().token!.split(".")[1], "base64url").toString());
  const token = jwt("A-rotated", claims.pushSessionId);
  app.useAppStore.setState({ token, refreshToken: token });
}
function bearerLabel(value: string) {
  return `Bearer ${JSON.parse(Buffer.from(value.slice(7).split(".")[1], "base64url").toString()).label}`;
}
function signIn(owner: "A" | "B") {
  const token = jwt(owner);
  app.useAppStore.getState().setAuth(token, `tenant-${owner}`, { id: owner, email: `${owner}@example.invalid`, name: owner }, token);
}
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("children" in value)) return [];
  const node = value as Element;
  return [node, ...node.children.flatMap(elements)];
}

// Persistent refs/state, Object.is dependency checks, old cleanup before new
// setup, stable useCallback: this executes the actual closures without RN.
const answerFromNotification = vi.fn();
function mount(name: keyof typeof code, tools: boolean = helpers.NOTIFICATION_TOOLS) {
  const values: any[] = [];
  const refs: Array<{ current: any }> = [];
  const callbacks: Array<{ deps: unknown[]; value: Function }> = [];
  const effects: Effect[] = [];
  let stateSlot = 0, refSlot = 0, callbackSlot = 0, effectSlot = 0;
  let scheduled: Array<() => void> = [];
  const appListeners = new Map<string, Set<Function>>();
  const focusListeners = new Map<Function, (() => void) | undefined>();
  const router = { push: vi.fn(), replace: vi.fn() };
  const openSettings = vi.fn().mockResolvedValue(undefined);
  const store = Object.assign((select: (state: ReturnType<typeof app.useAppStore.getState>) => unknown) => select(app.useAppStore.getState()), { getState: app.useAppStore.getState });
  const changed = (before: unknown[] | undefined, next: unknown[]) => !before || before.length !== next.length || next.some((value, index) => !Object.is(value, before[index]));
  const context = {
    exports: {} as Record<string, () => Element>,
    ...helpers, NOTIFICATION_TOOLS: tools,
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: new Proxy({}, { get: () => "#000" }) }), useWindowDimensions: () => ({ fontScale: 1 }),
    useT: () => (key: string) => key, useLocale: () => testLocale, useRouter: () => router,
    prepareSessionReply: async () => {}, answerFromNotification, isSessionReply: (r: { actionIdentifier?: string }) => r.actionIdentifier === "braavo.reply",
    useAppStore: store, getAuthSessionSnapshot: app.getAuthSessionSnapshot, isAuthSessionCurrent: app.isAuthSessionCurrent,
    Notifications: native, api: client.api, Linking: { openSettings },
    AppState: { currentState: "active", addEventListener: (event: string, listener: Function) => {
      const listeners = appListeners.get(event) ?? new Set(); listeners.add(listener); appListeners.set(event, listeners);
      return { remove: () => listeners.delete(listener) };
    } },
    useState: (initial: unknown) => {
      const slot = stateSlot++; if (!(slot in values)) values[slot] = initial;
      return [values[slot], (next: any) => { values[slot] = typeof next === "function" ? next(values[slot]) : next; }];
    },
    useRef: (initial: unknown) => refs[refSlot++] ?? (refs[refSlot - 1] = { current: initial }),
    useCallback: (callback: Function, deps: unknown[]) => {
      const slot = callbackSlot++; if (changed(callbacks[slot]?.deps, deps)) callbacks[slot] = { deps, value: callback };
      return callbacks[slot].value;
    },
    useEffect: (setup: Effect["setup"], deps: unknown[] = []) => {
      const slot = effectSlot++;
      if (changed(effects[slot]?.deps, deps)) scheduled.push(() => {
        effects[slot]?.cleanup?.(); const cleanup = setup();
        effects[slot] = { deps, setup, cleanup: typeof cleanup === "function" ? cleanup : undefined };
      });
    },
    useFocusEffect: (setup: Effect["setup"]) => {
      context.useEffect(() => {
        const cleanup = setup(); focusListeners.set(setup, typeof cleanup === "function" ? cleanup : undefined);
        return () => { focusListeners.get(setup)?.(); focusListeners.delete(setup); };
      }, [setup]);
    },
    ...Object.fromEntries(["ScrollView", "Text", "View", "GlassCard", "HomeWidgetRow", "Icon", "Pressable", "Toggle", "BackHeader", "MeshBackground"].map(value => [value, value])),
  };
  runInNewContext(code[name], context);
  const commit = () => {
    stateSlot = 0; refSlot = 0; callbackSlot = 0; effectSlot = 0; scheduled = [];
    const tree = context.exports[name === "NotificationsSettings" ? "default" : name]();
    scheduled.forEach(effect => effect()); return tree;
  };
  const view = () => {
    const tree = commit();
    return { tree, toggles: elements(tree).filter(node => node.type === "Toggle"),
      openSettings: elements(tree).find(node => node.type === "Pressable"),
      banner: elements(tree).some(node => node.children.includes("notifications.osOffBanner")) };
  };
  commit();
  return { commit, view, values, openSettings, router,
    appState: (state: string) => appListeners.get("change")?.forEach(listener => listener(state)),
    focus: () => focusListeners.forEach((cleanup, setup) => {
      cleanup?.(); const next = setup(); focusListeners.set(setup, typeof next === "function" ? next : undefined);
    }),
    strictReplay: () => effects.forEach(effect => { effect.cleanup?.(); const cleanup = effect.setup(); effect.cleanup = typeof cleanup === "function" ? cleanup : undefined; }),
    unmount: () => effects.forEach(effect => effect.cleanup?.()),
  };
}
function registrations() {
  return fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/devices/push-token"));
}
function registeredBearers() {
  return registrations().map(call => bearerLabel(call[1].headers.Authorization));
}

beforeEach(async () => {
  vi.resetModules(); vi.clearAllMocks(); secureItems.clear(); signInCount = 0;
  native.getPermissionsAsync.mockResolvedValue({ status: "granted" });
  native.requestPermissionsAsync.mockResolvedValue({ status: "granted" });
  native.getExpoPushTokenAsync.mockResolvedValue({ data: "ExponentPushToken[synthetic]" });
  testLocale = "en";
  const requestLocale = await import("./requestLocale");
  requestLocale.setRequestLocaleAccessor(() => testLocale);
  client = await import("./api");
  app = await import("./store");
  helpers = await import("./notifications");
  await app.useAppStore.persist.rehydrate(); helpers.resetPushTokenLifecycleForTests(); signIn("A");
  fetchSpy = vi.fn(async (url: string, options: RequestInit) => ({ status: 200, ok: true, json: async () => url.endsWith("/notification-prefs")
    ? { approvals: true, risks: true, runs: false, drafts: false } : { success: true, revision: JSON.parse(String(options.body ?? "{}")).revision } }));
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  client?.setApiRefreshHook(null); client?.setAuthSessionAccessor(null); client?.setOfflineModeAccessor(null);
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe("actual push hook owner and permission lifecycle", () => {
  it("keeps a legacy login usable without starting push permission or registration", async () => {
    app.useAppStore.getState().setAuth("legacy", "tenant-A", { id: "A", email: "A@example.invalid", name: "A" }, "legacy-refresh");
    mount("usePushNotifications"); await flush();
    expect(native.getPermissionsAsync).not.toHaveBeenCalled(); expect(registrations()).toHaveLength(0);
    expect(app.useAppStore.getState().token).toBe("legacy");
  });
  it("keeps a current success:false ACK retryable instead of marking the UI registered", async () => {
    fetchSpy.mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ success: false, revision: 1 }) });
    const hook = mount("usePushNotifications"); await flush();
    hook.appState("active"); await flush();
    expect(registrations().map(call => JSON.parse(call[1].body).revision)).toEqual([1, 2]);
    hook.appState("active"); await flush(); expect(registrations()).toHaveLength(2);
  });
  it("registers normally once for the current signed-in owner", async () => {
    mount("usePushNotifications"); await flush();
    expect(registeredBearers()).toEqual(["Bearer A"]); expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
  });
  it("re-syncs the device for a direct A-to-B transition after A registration completed", async () => {
    const hook = mount("usePushNotifications"); await flush(); signIn("B"); hook.commit(); await flush();
    expect(registeredBearers()).toEqual(["Bearer A", "Bearer B"]);
  });
  it("registers again for a tenant boundary even when the access token is unchanged", async () => {
    const hook = mount("usePushNotifications"); await flush();
    app.useAppStore.getState().setAuth(jwt("A"), "tenant-A-other", app.useAppStore.getState().user!, "refresh-A");
    hook.commit(); await flush();
    expect(registeredBearers()).toEqual(["Bearer A", "Bearer A"]);
  });
  it("registers again after logout and same-owner login batched before the next render", async () => {
    const hook = mount("usePushNotifications"); await flush();
    app.useAppStore.getState().clearAuth(); signIn("A"); hook.commit(); await flush();
    expect(registeredBearers()).toEqual(["Bearer A", "Bearer A"]);
  });
  it("restarts for B when A-to-B cancels an outstanding native token lookup", async () => {
    const late = deferred<{ data: string }>(); const started = deferred<void>();
    native.getExpoPushTokenAsync.mockImplementation(() => { started.resolve(); return late.promise; });
    const hook = mount("usePushNotifications"); await started.promise;
    signIn("B"); hook.commit(); late.resolve({ data: "ExponentPushToken[synthetic]" }); await flush();
    expect(registeredBearers()).toEqual(["Bearer B"]);
  });
  it("preserves a pending registration across access-token rotation for the same owner", async () => {
    const late = deferred<{ data: string }>(); const started = deferred<void>();
    native.getExpoPushTokenAsync.mockImplementation(() => { started.resolve(); return late.promise; });
    const hook = mount("usePushNotifications"); await started.promise;
    const generation = app.useAppStore.getState().sessionGeneration;
    rotate(); hook.commit();
    expect(app.useAppStore.getState().sessionGeneration).toBe(generation);
    late.resolve({ data: "ExponentPushToken[synthetic]" }); await flush();
    expect(registeredBearers()).toEqual(["Bearer A-rotated"]);
  });
  it("does not re-register an already completed same-owner token rotation", async () => {
    const hook = mount("usePushNotifications"); await flush();
    rotate(); hook.commit(); await flush();
    expect(registeredBearers()).toEqual(["Bearer A"]); expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
  });
  it("keeps logout cancellation and a subsequent explicit null-to-B login working", async () => {
    const late = deferred<{ data: string }>(); const started = deferred<void>();
    native.getExpoPushTokenAsync.mockImplementationOnce(() => { started.resolve(); return late.promise; });
    const hook = mount("usePushNotifications"); await started.promise; app.useAppStore.getState().clearAuth(); hook.commit();
    late.resolve({ data: "ExponentPushToken[synthetic]" }); await flush(); expect(registeredBearers()).toEqual([]);
    signIn("B"); hook.commit(); await flush(); expect(registeredBearers()).toEqual(["Bearer B"]);
  });
  it("survives setup-cleanup-setup with persistent refs before registration completes", async () => {
    const late = deferred<{ data: string }>(); const started = deferred<void>();
    native.getExpoPushTokenAsync.mockImplementation(() => { started.resolve(); return late.promise; });
    const hook = mount("usePushNotifications"); await started.promise; hook.strictReplay();
    late.resolve({ data: "ExponentPushToken[synthetic]" }); await flush(); expect(registeredBearers()).toEqual(["Bearer A"]);
  });
  it("can register when a denied OS permission becomes granted after returning to the app", async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" }); native.requestPermissionsAsync.mockResolvedValue({ status: "denied" });
    const hook = mount("usePushNotifications"); await flush(); expect(registeredBearers()).toEqual([]);
    hook.appState("background"); native.getPermissionsAsync.mockResolvedValue({ status: "granted" });
    hook.appState("active"); hook.commit(); await flush(); expect(registeredBearers()).toEqual(["Bearer A"]);
  });
  it("never prompts again when denied permission remains denied on repeated foreground checks", async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    native.requestPermissionsAsync.mockResolvedValueOnce({ status: "denied" });
    const hook = mount("usePushNotifications"); await flush();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    for (let attempt = 0; attempt < 2; attempt++) {
      hook.appState("background"); hook.appState("active"); await flush();
    }
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(3);
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(registeredBearers()).toEqual([]);
  });
  it("does not start another prompt or registration while the initial prompt is pending", async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    const prompt = deferred<{ status: string }>(); const started = deferred<void>();
    native.requestPermissionsAsync.mockImplementationOnce(() => { started.resolve(); return prompt.promise; });
    const hook = mount("usePushNotifications"); await started.promise;
    hook.appState("active"); hook.appState("active"); await flush();
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    prompt.resolve({ status: "granted" }); await flush();
    expect(registeredBearers()).toEqual(["Bearer A"]);
  });
  it("retries a failed registration on foreground using only granted permission", async () => {
    fetchSpy.mockResolvedValueOnce({ status: 500, ok: false, json: async () => ({ error: "Synthetic registration failure" }) });
    const hook = mount("usePushNotifications"); await flush();
    expect(registeredBearers()).toEqual(["Bearer A"]);
    hook.appState("active"); await flush();
    expect(registeredBearers()).toEqual(["Bearer A", "Bearer A"]);
    hook.appState("active"); await flush();
    expect(registeredBearers()).toEqual(["Bearer A", "Bearer A"]);
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
  });
  it("does not let a completed old-owner POST suppress the new owner's registration", async () => {
    const response = deferred<{ status: number; ok: boolean; json: () => Promise<{ success: boolean }> }>();
    const started = deferred<void>();
    fetchSpy.mockImplementationOnce(() => { started.resolve(); return response.promise; });
    const hook = mount("usePushNotifications"); await started.promise;
    signIn("B"); hook.commit(); await flush();
    expect(registeredBearers()).toEqual(["Bearer A", "Bearer B"]);
    response.resolve({ status: 200, ok: true, json: async () => ({ success: true }) }); await flush();
    hook.appState("active"); await flush();
    expect(registeredBearers()).toEqual(["Bearer A", "Bearer B"]);
  });
  it("cancels a pending registration on unmount and removes its foreground listener", async () => {
    const late = deferred<{ data: string }>(); const started = deferred<void>();
    native.getExpoPushTokenAsync.mockImplementationOnce(() => { started.resolve(); return late.promise; });
    const hook = mount("usePushNotifications"); await started.promise; hook.unmount();
    late.resolve({ data: "ExponentPushToken[synthetic]" }); await flush(); hook.appState("active"); await flush();
    expect(registeredBearers()).toEqual([]); expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    mount("usePushNotifications"); await flush();
    expect(registeredBearers()).toEqual(["Bearer A"]);
  });
  it("does not dispatch a permission prompt or token lookup after logout retires an initial query", async () => {
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise);
    const hook = mount("usePushNotifications"); await flush();
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    app.useAppStore.getState().clearAuth(); hook.commit();
    late.resolve({ status: "undetermined" }); await flush();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(registeredBearers()).toEqual([]);
  });
  it("does not dispatch a new prompt after unmount retires an initial permission query", async () => {
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise);
    const hook = mount("usePushNotifications"); await flush(); hook.unmount();
    late.resolve({ status: "undetermined" }); await flush();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(registeredBearers()).toEqual([]);
  });
  it("does not promote a readonly A query to a prompt after its joining B owner logs out", async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    native.requestPermissionsAsync.mockResolvedValue({ status: "denied" });
    const hook = mount("usePushNotifications"); await flush();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise);
    hook.appState("active"); await flush();
    signIn("B"); hook.commit(); await flush();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    app.useAppStore.getState().clearAuth(); hook.commit();
    late.resolve({ status: "denied" }); await flush();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(registeredBearers()).toEqual([]);
  });
  it("lets current B start its initial prompt after A's shared permission query is retired", async () => {
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise).mockResolvedValue({ status: "undetermined" });
    const hook = mount("usePushNotifications"); await flush();
    signIn("B"); hook.commit();
    late.resolve({ status: "undetermined" }); await flush();
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(registeredBearers()).toEqual(["Bearer B"]);
  });
  it("keeps current B eligible if its retired A starter's permission query rejects", async () => {
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise).mockResolvedValue({ status: "undetermined" });
    const hook = mount("usePushNotifications"); await flush(); signIn("B"); hook.commit();
    late.reject(new Error("Synthetic retired native query failure")); await flush();
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(registeredBearers()).toEqual(["Bearer B"]);
  });
  it("keeps a current query failure soft and retries on foreground without requesting permission", async () => {
    native.getPermissionsAsync.mockRejectedValueOnce(new Error("Synthetic current native query failure"));
    const hook = mount("usePushNotifications"); await flush();
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(registeredBearers()).toEqual([]);
    hook.appState("active"); await flush();
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(registeredBearers()).toEqual(["Bearer A"]);
  });
  it("keeps a replayed current setup eligible after its cancelled setup's initial query", async () => {
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise).mockResolvedValue({ status: "undetermined" });
    const hook = mount("usePushNotifications"); await flush(); hook.strictReplay();
    late.resolve({ status: "undetermined" }); await flush();
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(registeredBearers()).toEqual(["Bearer A"]);
  });
  it("keeps same-owner bearer rotation eligible while its initial permission query is pending", async () => {
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise);
    const hook = mount("usePushNotifications"); await flush();
    rotate(); hook.commit();
    late.resolve({ status: "undetermined" }); await flush();
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(registeredBearers()).toEqual(["Bearer A-rotated"]);
  });
  it("lets a live B login ask permission after joining A's denied readonly foreground query", async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    native.requestPermissionsAsync.mockResolvedValueOnce({ status: "denied" }).mockResolvedValue({ status: "granted" });
    const hook = mount("usePushNotifications"); await flush();
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise);
    hook.appState("active"); await flush(); signIn("B"); hook.commit();
    late.resolve({ status: "denied" }); await flush();
    expect(native.requestPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(registeredBearers()).toEqual(["Bearer B"]);
  });
  it("does not dispatch a token lookup after a granted query resolves for a logged-out owner", async () => {
    const late = deferred<{ status: string }>();
    native.getPermissionsAsync.mockImplementationOnce(() => late.promise);
    const hook = mount("usePushNotifications"); await flush();
    app.useAppStore.getState().clearAuth(); hook.commit();
    late.resolve({ status: "granted" }); await flush();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(registeredBearers()).toEqual([]);
  });
  it("keeps an already-dispatched prompt but skips the next token lookup after logout", async () => {
    const prompt = deferred<{ status: string }>(); const started = deferred<void>();
    native.getPermissionsAsync.mockResolvedValue({ status: "undetermined" });
    native.requestPermissionsAsync.mockImplementationOnce(() => { started.resolve(); return prompt.promise; });
    const hook = mount("usePushNotifications"); await started.promise;
    app.useAppStore.getState().clearAuth(); hook.commit();
    prompt.resolve({ status: "granted" }); await flush();
    expect(native.requestPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
    expect(registeredBearers()).toEqual([]);
  });
});

describe("actual notification settings OS permission readback", () => {
  it.each(["denied", "granted"])("renders the initial %s state and existing settings action", async (status) => {
    native.getPermissionsAsync.mockResolvedValue({ status }); const screen = mount("NotificationsSettings"); await flush();
    const view = screen.view(); expect(view.toggles).toHaveLength(4);
    expect(view.toggles.every(node => node.props.disabled === (status === "denied"))).toBe(true);
    expect(view.banner).toBe(status === "denied");
    if (status === "denied") { await view.openSettings!.props.onPress(); expect(screen.openSettings).toHaveBeenCalledOnce(); }
    expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
  });
  it.each([['denied', 'granted'], ['granted', 'denied']])("refreshes %s to %s when the app returns from OS settings", async (before, after) => {
    native.getPermissionsAsync.mockResolvedValue({ status: before }); const screen = mount("NotificationsSettings"); await flush();
    if (before === "denied") await screen.view().openSettings!.props.onPress();
    screen.appState("background"); native.getPermissionsAsync.mockResolvedValue({ status: after }); screen.appState("active");
    screen.commit(); await flush(); const view = screen.view();
    expect(view.toggles.map(node => node.props.disabled)).toEqual([after === "denied", after === "denied", after === "denied", after === "denied"]);
    expect(view.banner).toBe(after === "denied");
    expect(native.getPermissionsAsync.mock.calls.length).toBeGreaterThan(1);
  });
  it("does not let an older permission query overwrite a newer completed result", async () => {
    const old = deferred<{ status: string }>(); native.getPermissionsAsync.mockImplementationOnce(() => old.promise);
    const screen = mount("NotificationsSettings"); rotate(); screen.commit(); await flush();
    expect(screen.view().banner).toBe(false); old.resolve({ status: "denied" }); await flush();
    expect(screen.view().banner).toBe(false); expect(screen.view().toggles.every(node => node.props.disabled === false)).toBe(true);
  });
  it("reads changed permission on focus without requesting permission", async () => {
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
    const screen = mount("NotificationsSettings"); await flush(); expect(screen.view().banner).toBe(true);
    native.getPermissionsAsync.mockResolvedValue({ status: "granted" }); screen.focus(); await flush();
    expect(screen.view().banner).toBe(false);
    expect(screen.view().toggles.every(node => node.props.disabled === false)).toBe(true);
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
  });
  it("keeps the latest foreground permission result when earlier reads settle late", async () => {
    const screen = mount("NotificationsSettings"); await flush();
    const old = deferred<{ status: string }>(); native.getPermissionsAsync.mockImplementationOnce(() => old.promise);
    screen.appState("active");
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" }); screen.appState("active"); await flush();
    expect(screen.view().banner).toBe(true);
    old.resolve({ status: "granted" }); await flush();
    expect(screen.view().banner).toBe(true);
    expect(screen.view().toggles.every(node => node.props.disabled === true)).toBe(true);
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
  });
  it("ignores a permission read after unmount and removes the foreground listener", async () => {
    const late = deferred<{ status: string }>(); native.getPermissionsAsync.mockImplementationOnce(() => late.promise);
    const screen = mount("NotificationsSettings"); await flush();
    expect(screen.values[0]).toBeNull(); screen.unmount();
    late.resolve({ status: "denied" }); await flush(); screen.appState("active"); await flush();
    expect(screen.values[0]).toBeNull(); expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
  });
  it("treats a failed readonly permission query as a soft failure and allows a later read", async () => {
    const screen = mount("NotificationsSettings"); await flush();
    native.getPermissionsAsync.mockRejectedValueOnce(new Error("Synthetic native permission failure"));
    screen.appState("active"); await flush(); expect(screen.view().banner).toBe(false);
    native.getPermissionsAsync.mockResolvedValue({ status: "denied" }); screen.appState("active"); await flush();
    expect(screen.view().banner).toBe(true); expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});

// Independent review delta: real hook/store/queue/API closures; Expo, RN and fetch are synthetic.
describe("actual hook locale metadata lifecycle", () => {
  function metadata() { return fetchSpy.mock.calls.filter(call => String(call[0]).endsWith("/devices/push-token/locale")); }
  function payloads() { return metadata().map(call => JSON.parse(call[1].body)); }
  function response(options?: RequestInit) { return { status: 200, ok: true, json: async () => ({ success: true, revision: JSON.parse(String(options?.body ?? "{}")).revision }) }; }
  it("follows initial registration with locale metadata and the same request locale", async () => {
    mount("usePushNotifications"); await flush();
    expect(registeredBearers()).toEqual(["Bearer A"]);
    expect(payloads()).toEqual([{ token: "ExponentPushToken[synthetic]", locale: "en", revision: 1 }]);
    expect(metadata()[0][1].method).toBe("PATCH");
    expect(metadata()[0][1].headers).toMatchObject({ "Accept-Language": "en" });
    expect(bearerLabel(metadata()[0][1].headers.Authorization)).toBe("Bearer A");
  });
  it("changes language without asking permission, looking up a token, or posting registration again", async () => {
    const hook = mount("usePushNotifications"); await flush();
    const permissions = native.getPermissionsAsync.mock.calls.length;
    testLocale = "ar"; hook.commit(); await flush(); testLocale = "pl"; hook.commit(); await flush();
    expect(payloads().map(p => p.locale)).toEqual(["en", "ar", "pl"]);
    expect(metadata().map(c => c[1].headers["Accept-Language"])).toEqual(["en", "ar", "pl"]);
    expect(registrations()).toHaveLength(1); expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(native.getPermissionsAsync).toHaveBeenCalledTimes(permissions);
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled(); hook.unmount();
  });
  it("coalesces synchronous language changes to the final queued metadata only", async () => {
    const hook = mount("usePushNotifications"); await flush();
    testLocale = "ar"; hook.commit(); testLocale = "ko"; hook.commit(); await flush();
    expect(payloads().map(p => p.locale)).toEqual(["en", "ko"]);
    expect(registrations()).toHaveLength(1); expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce();
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled(); hook.unmount();
  });
  it("uses the latest selected language after an already pending initial token lookup", async () => {
    const late = deferred<{ data: string }>();
    native.getExpoPushTokenAsync.mockImplementationOnce(() => late.promise);
    const hook = mount("usePushNotifications"); await flush(); testLocale = "zh-Hans"; hook.commit();
    late.resolve({ data: "ExponentPushToken[synthetic]" }); await flush();
    expect(payloads().map(p => p.locale)).toEqual(["zh-Hans"]);
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce(); hook.unmount();
  });
  it("retries failed metadata on foreground without another OS permission or Expo token call", async () => {
    let rejected = false;
    fetchSpy.mockImplementation(async (url: string, options: RequestInit) => {
      if (url.endsWith("/devices/push-token/locale") && !rejected) { rejected = true; throw Error("Synthetic metadata failure"); }
      return response(options);
    });
    const hook = mount("usePushNotifications"); await flush(); expect(metadata()).toHaveLength(1);
    hook.appState("active"); await flush();
    expect(payloads().map(p => p.locale)).toEqual(["en", "en"]);
    expect(registrations()).toHaveLength(1); expect(native.getPermissionsAsync).toHaveBeenCalledOnce();
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce(); expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    hook.unmount();
  });
  it("drops queued A metadata across an A-to-B owner transition with distinct signed sessions and identical display labels", async () => {
    const late = deferred<ReturnType<typeof response>>(); let held = false;
    fetchSpy.mockImplementation(async (url: string, options: RequestInit) => {
      if (url.endsWith("/devices/push-token/locale") && !held) { held = true; return late.promise; }
      return response(options);
    });
    const hook = mount("usePushNotifications"); await flush(); testLocale = "ar"; hook.commit();
    app.useAppStore.getState().setAuth(jwt("A"), "tenant-B", { id: "B", email: "B@example.invalid", name: "B" }, "refresh-B");
    testLocale = "ko"; hook.commit(); await flush(); late.resolve(response()); await flush();
    expect(registeredBearers()).toEqual(["Bearer A", "Bearer A"]);
    expect(payloads().map(p => p.locale)).toEqual(["en", "ko"]);
    expect(metadata().every(c => bearerLabel(c[1].headers.Authorization) === "Bearer A")).toBe(true);
    hook.unmount();
  });
  it("drops a queued language update after logout retires its owner", async () => {
    const late = deferred<ReturnType<typeof response>>(); let held = false;
    fetchSpy.mockImplementation(async (url: string, options: RequestInit) => {
      if (url.endsWith("/devices/push-token/locale") && !held) { held = true; return late.promise; }
      return response(options);
    });
    const hook = mount("usePushNotifications"); await flush(); testLocale = "ja"; hook.commit();
    app.useAppStore.getState().clearAuth(); hook.commit(); late.resolve(response()); await flush();
    expect(payloads().map(p => p.locale)).toEqual(["en"]); hook.unmount();
  });
  it("reads a rotated same-owner bearer at queued dispatch without reacquiring the device token", async () => {
    const late = deferred<ReturnType<typeof response>>(); let held = false;
    fetchSpy.mockImplementation(async (url: string, options: RequestInit) => {
      if (url.endsWith("/devices/push-token/locale") && !held) { held = true; return late.promise; }
      return response(options);
    });
    const hook = mount("usePushNotifications"); await flush(); testLocale = "pl"; hook.commit();
    rotate(); hook.commit();
    late.resolve(response()); await flush();
    expect(metadata().map(c => bearerLabel(c[1].headers.Authorization))).toEqual(["Bearer A", "Bearer A-rotated"]);
    expect(payloads().map(p => p.locale)).toEqual(["en", "pl"]);
    expect(native.getExpoPushTokenAsync).toHaveBeenCalledOnce(); hook.unmount();
  });
});

describe("actual metadata wrapper deadline", () => {
  it("settles a stalled native fetch at five seconds and lets the next locale dispatch", async () => {
    await client.api.registerPushToken(app.useAppStore.getState().token!, { token: "synthetic", platform: "ios", deviceName: null, osVersion: null });
    fetchSpy.mockClear();
    vi.useFakeTimers();
    try {
      fetchSpy.mockImplementationOnce(() => new Promise(() => {}));
      const a = helpers.queuePushLocaleSync({ locale: "en", pushToken: "synthetic", getAuthToken: () => app.useAppStore.getState().token, shouldContinue: () => true });
      for (let index = 0; index < 12; index++) await Promise.resolve();
      testLocale = "pl";
      const b = helpers.queuePushLocaleSync({ locale: "pl", pushToken: "synthetic", getAuthToken: () => app.useAppStore.getState().token, shouldContinue: () => true });
      await vi.advanceTimersByTimeAsync(4999); expect(fetchSpy).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1); expect(await a).toBe(false); expect(await b).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[0][1].signal.aborted).toBe(true);
      expect(JSON.parse(fetchSpy.mock.calls[1][1].body).locale).toBe("pl");
      expect(native.getPermissionsAsync).not.toHaveBeenCalled();
      expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
      expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe("notification tap ownership", () => {
  const response = (id: string) => ({ notification: { request: { content: { data: { kind: "run", id } } } } });
  it("hands an answer in words over and opens nothing, at the start and while running", async () => {
    const words = { ...response("r1"), actionIdentifier: "braavo.reply", userText: "Yes" };
    answerFromNotification.mockClear();
    native.getLastNotificationResponseAsync.mockResolvedValue(words);
    const hook = mount("usePushNotifications"); await flush();
    native.addNotificationResponseReceivedListener.mock.calls.at(-1)![0](words);
    expect(answerFromNotification).toHaveBeenCalledTimes(2);
    expect(answerFromNotification).toHaveBeenLastCalledWith(words, testLocale);
    expect(hook.router.push).not.toHaveBeenCalled();
    expect(hook.router.replace).not.toHaveBeenCalled();
  });
  it("does not replay the OS response when the keyed root stack remounts for B", async () => {
    native.getLastNotificationResponseAsync.mockResolvedValue(response("old"));
    try {
      const first = mount("usePushNotifications");
      await flush();
      expect(first.router.push).toHaveBeenCalledWith("/runs/old");
      signIn("B");
      native.addNotificationResponseReceivedListener.mock.calls.at(-1)![0](response("late"));
      expect(first.router.push).toHaveBeenCalledTimes(1);
      first.unmount();
      const next = mount("usePushNotifications");
      await flush();
      expect(next.router.push).not.toHaveBeenCalled();
      native.addNotificationResponseReceivedListener.mock.calls.at(-1)![0](response("fresh"));
      expect(next.router.push).toHaveBeenCalledWith("/runs/fresh");
    } finally { native.getLastNotificationResponseAsync.mockResolvedValue(null); }
  });

  it("does not re-read a pending startup response for a new account", async () => {
    const pending = deferred<unknown>();
    native.getLastNotificationResponseAsync.mockReturnValueOnce(pending.promise);
    const first = mount("usePushNotifications");
    first.unmount();
    signIn("B");
    const next = mount("usePushNotifications");
    pending.resolve(response("old"));
    await flush();
    expect(native.getLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
    expect(next.router.push).not.toHaveBeenCalled();
  });

  it.each(["account", "unmount", "newer tap"])("discards a delayed startup tap after %s", async reason => {
    const pending = deferred<unknown>();
    native.getLastNotificationResponseAsync.mockReturnValueOnce(pending.promise);
    const hook = mount("usePushNotifications");
    if (reason === "account") { signIn("B"); hook.commit(); }
    if (reason === "unmount") hook.unmount();
    if (reason === "newer tap") native.addNotificationResponseReceivedListener.mock.calls.at(-1)![0](response("fresh"));
    pending.resolve(response("old"));
    await flush();
    expect(hook.router.push.mock.calls).toEqual(reason === "newer tap" ? [["/runs/fresh"]] : []);
  });
});

describe("MOB-09 notification preference recovery", () => {
  const prefs = { approvals: false, risks: true, runs: false, drafts: true };
  it.each(["offline", "partial"])("never enables guessed preferences after a %s read", async failure => {
    const read = vi.spyOn(client.api, "getNotificationPrefs");
    if (failure === "offline") read.mockRejectedValueOnce(new Error("offline"));
    else read.mockResolvedValueOnce({ approvals: false } as typeof prefs);
    read.mockResolvedValueOnce(prefs);
    const screen = mount("NotificationsSettings");
    await flush();
    const view = screen.view();
    expect(view.toggles.some(node => !node.props.disabled)).toBe(false);
    const retry = elements(view.tree).find(node => node.props.accessibilityLabel === "common.retry");
    expect(retry).toBeDefined();
    retry!.props.onPress();
    await flush();
    expect(screen.view().toggles.map(node => node.props.value)).toEqual(Object.values(prefs));
  });

  it("writes exactly the enabled channel and shows the confirmed result", async () => {
    const save = vi.spyOn(client.api, "updateNotificationPrefs").mockResolvedValue({ success: true });
    vi.spyOn(client.api, "getNotificationPrefs").mockResolvedValueOnce(prefs).mockResolvedValueOnce({ ...prefs, runs: true });
    const screen = mount("NotificationsSettings"); await flush();
    screen.view().toggles[2].props.onValueChange(true);
    await flush();
    expect(save).toHaveBeenCalledExactlyOnceWith(app.useAppStore.getState().token, { runs: true });
    expect(screen.view().toggles[2].props.value).toBe(true);
  });

  it("coalesces rapid writes and verifies saved values against the server", async () => {
    const write = deferred<{ success: boolean }>();
    const save = vi.spyOn(client.api, "updateNotificationPrefs").mockReturnValueOnce(write.promise);
    const read = vi.spyOn(client.api, "getNotificationPrefs").mockResolvedValue(prefs);
    const screen = mount("NotificationsSettings"); await flush();
    const toggle = screen.view().toggles[0].props.onValueChange;
    toggle(true); toggle(true);
    expect(save).toHaveBeenCalledTimes(1);
    write.resolve({ success: true }); await flush();
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.view().toggles[0].props.value).toBe(false);
    expect(elements(screen.view().tree).some(n => n.props.accessibilityRole === "alert")).toBe(true);
  });

  it.each(["account", "unmount", "denied"])("ignores detached toggles after %s", async reason => {
    const save = vi.spyOn(client.api, "updateNotificationPrefs");
    const screen = mount("NotificationsSettings"); await flush();
    const toggle = screen.view().toggles[0].props.onValueChange;
    if (reason === "account") signIn("B");
    if (reason === "unmount") screen.unmount();
    if (reason === "denied") {
      native.getPermissionsAsync.mockResolvedValue({ status: "denied" });
      screen.appState("active"); await flush();
    }
    toggle(false);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("MOB-09 staged presets and device checks", () => {
  it.each([
    ["all", true, true],
    ["decisionsOnly", true, false],
    ["silent", false, false],
  ] as const)("saves %s as one four-channel change and shows the server readback", async (mode, approvals, rest) => {
    const values = { approvals, risks: rest, runs: rest, drafts: rest };
    const save = vi.spyOn(client.api, "updateNotificationPrefs").mockResolvedValue({ success: true });
    vi.spyOn(client.api, "getNotificationPrefs")
      .mockResolvedValueOnce({ approvals: true, risks: true, runs: false, drafts: false })
      .mockResolvedValueOnce(values);
    const screen = mount("NotificationsSettings", true); await flush();
    const control = () => elements(screen.view().tree).find(n => n.props.accessibilityLabel === "notifications." + mode)!;
    control().props.onPress();
    await flush();
    expect(save).toHaveBeenCalledExactlyOnceWith(app.useAppStore.getState().token, values);
    expect(control().props.accessibilityState.selected).toBe(true);
    expect(screen.view().toggles.map(n => n.props.value)).toEqual(Object.values(values));
    expect(elements(screen.view().tree).some(n => n.children.includes("notifications.localCheck"))).toBe(true);
    expect(native.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  it("keeps presets off by default and identifies a session without push authority when staged", async () => {
    const off = mount("NotificationsSettings"); await flush();
    expect(elements(off.view().tree).some(n => n.children.includes("notifications.all"))).toBe(false);
    off.unmount();
    app.useAppStore.getState().setAuth("legacy", "tenant-A", { id: "A", email: "A@example.invalid", name: "A" }, "legacy-refresh");
    const on = mount("NotificationsSettings", true); await flush();
    expect(elements(on.view().tree).some(n => n.children.includes("notifications.sessionMissing"))).toBe(true);
    expect(native.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });
});

it.each(["focus", "foreground"])("holds writes until fresh OS evidence on %s and retires previous controls", async reason => {
  const save = vi.spyOn(client.api, "updateNotificationPrefs").mockResolvedValue({ success: true });
  const screen = mount("NotificationsSettings"); await flush();
  const old = screen.view().toggles[0].props.onValueChange;
  const check = deferred<{ status: string }>();
  native.getPermissionsAsync.mockReturnValueOnce(check.promise);
  if (reason === "focus") screen.focus();
  else { screen.appState("background"); screen.appState("active"); }
  old(false);
  const waiting = screen.view().toggles[0].props;
  waiting.onValueChange(false);
  expect(save).not.toHaveBeenCalled();
  expect(waiting.disabled).toBe(true);
  check.resolve({ status: "granted" }); await flush();
  old(false);
  waiting.onValueChange(false);
  expect(save).not.toHaveBeenCalled();
  screen.view().toggles[0].props.onValueChange(false);
  expect(save).toHaveBeenCalledTimes(1);
});

it("pins an approval detail tap to its authenticated owner before routing", async () => {
  const target = await import("./approvalTarget");
  vi.spyOn(helpers, "resolveNotificationRoute").mockReturnValue("/approval/a1");
  const hook = mount("usePushNotifications");
  native.addNotificationResponseReceivedListener.mock.calls.at(-1)![0]({
    notification: { request: { content: { data: { v: 1, kind: "approval", id: "a1" } } } },
  });
  const route = String(hook.router.push.mock.calls.at(-1)?.[0]);
  expect(route).toMatch(/^\/approval\/a1\?tap=\d+$/);
  const tap = route.split("=")[1];
  expect(target.matchesApprovalTap("a1", app.getAuthSessionSnapshot(), tap)).toBe(true);
  signIn("B");
  expect(target.matchesApprovalTap("a1", app.getAuthSessionSnapshot(), tap)).toBe(false);
  hook.unmount();
});

it("reads back desktop suppression and sends only a deliberate single session test", async () => {
  const values = { approvals: true, risks: true, runs: true, drafts: false, suppressWhenDesktopActive: false };
  vi.spyOn(client.api, "getNotificationPrefs").mockResolvedValueOnce(values).mockResolvedValue({ ...values, suppressWhenDesktopActive: true });
  const save = vi.spyOn(client.api, "updateNotificationPrefs").mockResolvedValue({ success: true });
  const send = vi.spyOn(client.api, "testNotification").mockResolvedValue({ result: "accepted" });
  const screen = mount("NotificationsSettings", true); await flush();
  screen.view().toggles[0].props.onValueChange(true); await flush();
  expect(save).toHaveBeenCalledWith(app.useAppStore.getState().token, { suppressWhenDesktopActive: true });
  expect(screen.view().toggles[0].props.value).toBe(true);
  const press = elements(screen.view().tree).find(n => n.props.accessibilityLabel === "notifications.testHere")!.props.onPress;
  press(); press(); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(app.useAppStore.getState().token);
  expect(elements(screen.view().tree).some(n => n.children.includes("notifications.accepted"))).toBe(true);
  signIn("B");
  press();
  expect(send).toHaveBeenCalledTimes(1);
});

it("reenables diagnostics after refocus without showing an old ticket", async () => {
  const reply = deferred<{ result: "accepted" }>();
  vi.spyOn(client.api, "getNotificationPrefs").mockResolvedValue({
    approvals: true, risks: true, runs: true, drafts: false, suppressWhenDesktopActive: false,
  });
  vi.spyOn(client.api, "testNotification").mockReturnValue(reply.promise);
  const screen = mount("NotificationsSettings", true); await flush();
  const control = () => elements(screen.view().tree).find(n => n.props.accessibilityLabel === "notifications.testHere")!;
  control().props.onPress();
  screen.focus(); await flush();
  expect(control().props.disabled).toBe(true);
  reply.resolve({ result: "accepted" }); await flush();
  expect(control().props.disabled).toBe(false);
  expect(elements(screen.view().tree).some(n => n.children.includes("notifications.accepted"))).toBe(false);
});
