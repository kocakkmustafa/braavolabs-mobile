import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { URL } from "node:url";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./i18n", () => ({ t: (key: string) => key }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));

let client: typeof import("./api");
let app: typeof import("./store");
let fetchSpy: ReturnType<typeof vi.fn>;
type AuthPayload = Awaited<ReturnType<typeof client.api.login>>;
type Element = { type: string; props: Record<string, any>; children: unknown[] };
type Screen = "LoginScreen" | "RegisterScreen";
type Provider = "apple" | "google" | "github";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(ok => { resolve = ok; });
  return { promise, resolve };
}
function response(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}
function authResponse(owner: "A" | "B"): AuthPayload {
  return { token: owner, refreshToken: `refresh-${owner}`, user: {
    id: owner, email: `${owner}@example.invalid`, name: owner,
  }, tenant: { id: `tenant-${owner}` } } as AuthPayload;
}
function declaration(path: string, name: string) {
  const source = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return source.statements.find(node => (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === name ||
    ts.isVariableStatement(node) && node.declarationList.declarations.some(value => value.name.getText(source) === name))!.getText(source);
}
function compile(source: string) {
  return ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element",
  } }).outputText;
}
const code = {
  LoginScreen: compile(declaration("../app/(auth)/login.tsx", "LoginScreen")),
  RegisterScreen: compile(declaration("../app/(auth)/register.tsx", "RegisterScreen")),
  OAuthButtonRow: compile(`${declaration("../components/OAuthButtonRow.tsx", "styles")}\n${declaration("../components/OAuthButtonRow.tsx", "OAuthButtonRow")}`),
};
const OAuthError = runInNewContext(`${compile(declaration("./oauth.ts", "OAuthError"))}\nOAuthError;`, { exports: {} });
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("children" in value)) return [];
  const node = value as Element;
  return [node, ...node.children.flatMap(elements)];
}

// Actual auth JSX/closures and REST client with real Zustand. Native runners,
// hook scheduling and RN primitives are controlled source-tier fixtures only.
function component(name: Screen | "OAuthButtonRow", initial: unknown[], props: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const values = [...initial];
  const writes: Array<{ slot: number; value: unknown }> = [];
  const effects: Array<() => void | (() => void)> = [];
  const replace = vi.fn();
  let index = 0;
  const context = {
    exports: {} as Record<string, (props: Record<string, unknown>) => Element>,
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    StyleSheet: { create: (styles: unknown) => styles },
    useTheme: () => ({ colors: {}, isDark: true }), useT: () => (key: string) => key,
    useNavigation: () => ({}), useDisclosureLink: () => ({ openPrivacy: vi.fn(), openTerms: vi.fn() }),
    useRevealAboveKeyboard: () => ({ section: {} }), useWindowDimensions: () => ({ fontScale: 1 }), useRouter: () => ({ replace }), useOpenChat: () => () => replace("/chat"),
    useAppStore: (select: (state: ReturnType<typeof app.useAppStore.getState>) => unknown) => select(app.useAppStore.getState()),
    getAuthSessionSnapshot: app.getAuthSessionSnapshot, isAuthSessionCurrent: app.isAuthSessionCurrent,
    useState: (initial: unknown) => { const slot = index++; if (!(slot in values)) values[slot] = initial;
      return [values[slot], (value: unknown) => { values[slot] = value; writes.push({ slot, value }); }]; },
    useRef: (value: unknown) => ({ current: value }), useEffect: (effect: () => void | (() => void)) => effects.push(effect),
    api: client.api, ApiError: client.ApiError, SessionChangedError: client.SessionChangedError,
    messageForApiStatus: (status: number) => `status:${status}`, messageForOAuthCode: (code: string) => code,
    errorMessage: () => "safe-error", OAuthError, radii: { sm: 8 },
    Platform: { OS: "ios" }, oauthAvailability: { apple: true, google: true, github: true },
    Haptics: { impactAsync: vi.fn().mockResolvedValue(undefined), ImpactFeedbackStyle: { Light: "light" } },
    AppleAuthentication: { AppleAuthenticationButton: "AppleButton", AppleAuthenticationButtonType: { CONTINUE: "continue" },
      AppleAuthenticationButtonStyle: { WHITE: "white", BLACK: "black" } },
    ...Object.fromEntries(["View", "Text", "KeyboardAvoidingView", "ScrollView", "AccountDeletionNotice", "MeshBackground",
      "HelmetLogo", "OAuthButtonRow", "Input", "Button", "Link", "Pressable", "Icon", "AiDisclosureLink", "ActivityIndicator",
      "ProviderButton", "GoogleGlyph", "FontAwesome"].map(value => [value, value])),
    ...extra,
  };
  runInNewContext(code[name], context);
  const tree = context.exports[name === "OAuthButtonRow" ? name : "default"](props);
  const cleanups = effects.map(effect => effect()).filter((value): value is () => void => typeof value === "function");
  return { tree, replace, writes, unmount: () => cleanups.forEach(cleanup => cleanup()) };
}
function screen(name: Screen) {
  const mounted = component(name, name === "LoginScreen"
    ? ["A@example.invalid", "Synthetic-password-1!", false, null, false]
    : ["A", "A workspace", "A@example.invalid", "Synthetic-password-1!", true, false, null, false]);
  const nodes = elements(mounted.tree);
  const submit = nodes.find(node => node.type === "Button")!.props.onPress as () => Promise<void>;
  const handlers = nodes.find(node => node.type === "OAuthButtonRow")!.props.handlers;
  return { ...mounted, submit, handlers };
}

beforeEach(async () => {
  vi.resetModules();
  client = await import("./api");
  app = await import("./store");
  await app.useAppStore.persist.rehydrate();
  app.useAppStore.getState().clearAuth();
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  client.setApiRefreshHook(null);
  client.setAuthSessionAccessor?.(null);
  client.setOfflineModeAccessor(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("anonymous auth responses retain their initiating owner and mounted screen", () => {
  it.each((["LoginScreen", "RegisterScreen"] as const).flatMap(name =>
    (["B Google login", "logout", "unmount"] as const).map(boundary => ({ name, boundary }))))(
    "$name ignores late email A after $boundary", async ({ name, boundary }) => {
      const late = deferred<Response>();
      fetchSpy.mockImplementation((url: string) => String(url).endsWith("/auth/google/mobile")
        ? Promise.resolve(response(authResponse("B"))) : late.promise);
      const form = screen(name);
      const pending = form.submit();
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledOnce());
      if (boundary === "B Google login") await form.handlers.onGoogle({ provider: "google", idToken: "B-google", nonce: "b".repeat(64) });
      else if (boundary === "logout") app.useAppStore.getState().clearAuth();
      else form.unmount();
      const expected = app.useAppStore.getState();
      const writes = form.writes.length;
      late.resolve(response(authResponse("A")));
      await pending;
      expect(app.useAppStore.getState()).toEqual(expected);
      expect(form.replace.mock.calls).toEqual(boundary === "B Google login" ? [["/chat"]] : []);
      expect(form.writes).toHaveLength(writes);
    });

  it.each(["LoginScreen", "RegisterScreen"] as const)("%s guards completeAuth even when the API's resolved callback is already queued", async name => {
    const late = deferred<AuthPayload>();
    vi.spyOn(client.api, name === "LoginScreen" ? "login" : "register").mockImplementationOnce(() => late.promise);
    fetchSpy.mockResolvedValue(response(authResponse("B")));
    const form = screen(name);
    const pending = form.submit();
    await form.handlers.onGoogle({ provider: "google", idToken: "B-google", nonce: "b".repeat(64) });
    const expected = app.useAppStore.getState();
    late.resolve(authResponse("A"));
    await pending;
    expect(app.useAppStore.getState()).toEqual(expected);
    expect(form.replace.mock.calls).toEqual([["/chat"]]);
  });

  it.each((["apple", "google", "github"] as const).flatMap(provider =>
    (["B login", "unmount"] as const).map(boundary => ({ provider, boundary }))))(
    "$provider native credentials cannot start a late backend auth after $boundary", async ({ provider, boundary }) => {
      const native = deferred<unknown>();
      const runner = vi.fn(() => native.promise);
      const form = screen("LoginScreen");
      fetchSpy.mockImplementation((_url: string, options: RequestInit) => Promise.resolve(response(
        authResponse(JSON.parse(String(options.body)).idToken === "B-google" ? "B" : "A"))));
      const onError = vi.fn();
      const nativeName: Record<Provider, string> = { apple: "signInWithApple", google: "signInWithGoogle", github: "signInWithGithub" };
      const row = component("OAuthButtonRow", [], { handlers: { ...form.handlers, onError } }, { [nativeName[provider]]: runner });
      const button = elements(row.tree).find(node => provider === "apple" ? node.type === "AppleButton"
        : node.type === "ProviderButton" && node.props.label === `auth.continueWith${provider === "google" ? "Google" : "Github"}`)!;
      const pending = button.props.onPress();
      await vi.waitFor(() => expect(runner).toHaveBeenCalledOnce());
      if (boundary === "B login") await form.handlers.onGoogle({ provider: "google", idToken: "B-google", nonce: "b".repeat(64) });
      else row.unmount();
      const expected = app.useAppStore.getState();
      native.resolve(provider === "apple" ? { provider, identityToken: "A-apple", fullName: null, nonce: "a".repeat(64) }
        : provider === "google" ? { provider, idToken: "A-google", nonce: "a".repeat(64) } : { provider, code: "A-github", redirectUri: "braavolabs://oauth" });
      await pending;
      expect(app.useAppStore.getState()).toEqual(expected);
      expect(fetchSpy).toHaveBeenCalledTimes(boundary === "B login" ? 1 : 0);
      expect(form.replace.mock.calls).toEqual(boundary === "B login" ? [["/chat"]] : []);
      expect(onError).not.toHaveBeenCalled();
    });
});


describe("both auth screens forward the provider attempt nonce", () => {
  it.each((["LoginScreen", "RegisterScreen"] as const).flatMap(name =>
    (["apple", "google"] as const).map(provider => ({ name, provider }))))("$name forwards $provider nonce", async ({ name, provider }) => {
    fetchSpy.mockResolvedValue(response(authResponse("A")));
    const form = screen(name);
    const nonce = "ab".repeat(32);
    if (provider === "apple") await form.handlers.onApple({ provider, identityToken: "A-apple", nonce, fullName: null });
    else await form.handlers.onGoogle({ provider, idToken: "A-google", nonce });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body).nonce).toBe(nonce);
  });
});


describe("both auth screens dispatch Android single-use Google code", () => {
  it.each(["LoginScreen", "RegisterScreen"] as const)("%s uses the code endpoint without trusting client ID token", async name => {
    fetchSpy.mockResolvedValue(response(authResponse("A")));
    const form = screen(name);
    await form.handlers.onGoogle({ provider: "google", serverAuthCode: "one-use-google-code" });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(fetchSpy.mock.calls[0][0]).toContain("/auth/google/mobile/code");
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ code: "one-use-google-code" });
  });
});
