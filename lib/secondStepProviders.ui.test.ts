import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A sign-in with a provider up to the session: the real buttons, provider wrapper, screens, frame, api client and store.
// Only the provider's own sheet, the device storage and the server are synthetic. Not a device test.
const ui = vi.hoisted(() => ({
  os: "ios", path: "/login", went: [] as string[], back: new Set<() => boolean>(), written: [] as string[], sheets: 0,
}));
vi.mock("react-native", () => ({
  ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "ScrollView", "KeyboardAvoidingView", "Modal", "ActivityIndicator", "Image"].map(n => [n, n])),
  Platform: { get OS() { return ui.os; }, select: (o: any) => o[ui.os] }, I18nManager: { isRTL: false, allowRTL: () => {}, forceRTL: () => {} },
  StyleSheet: { absoluteFill: {}, hairlineWidth: 1, create: (s: unknown) => s }, Alert: { alert: () => {} }, Keyboard: { isVisible: () => false },
  Linking: { openURL: async () => {} },
  AccessibilityInfo: { announceForAccessibility: () => {}, isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: (_: string, run: () => boolean) => { ui.back.add(run); return { remove: () => { ui.back.delete(run); } }; } },
  useColorScheme: () => "light", useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("expo-router", () => {
  const router = { replace: (to: string) => { ui.went.push(to); }, push: () => {} };
  return { Link: "Link", router, usePathname: () => ui.path, useRouter: () => router, useNavigation: () => ({ addListener: () => () => {}, isFocused: () => true }), useNavigationContainerRef: () => ({ current: null }) };
});
vi.mock("expo-haptics", () => ({ impactAsync: async () => {}, selectionAsync: async () => {}, ImpactFeedbackStyle: { Light: "light" } }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async (_: string, v: string) => { ui.written.push(v); } } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async (_: string, v: string) => { ui.written.push(v); }, removeItem: async () => {} } }));
vi.mock("./useRevealAboveKeyboard", () => ({ useRevealAboveKeyboard: () => ({ scroll: {}, section: {} }) }));
vi.mock("../components/Icon", () => ({ Icon: () => null }));
vi.mock("../components/HelmetLogo", () => ({ HelmetLogo: () => null }));
vi.mock("../components/AiDisclosureLink", () => ({ AiDisclosureLink: () => null }));
vi.mock("../components/AccountDeletionNotice", () => ({ AccountDeletionNotice: () => null }));
// The picture of the Google button: node cannot read one, the bundler of the app gives a number.
createRequire(import.meta.url).extensions[".png"] = module => { module.exports = 1; };
vi.mock("@expo/vector-icons", () => ({ FontAwesome: () => null }));
// The provider's side.
const idToken = () => `e30.${Buffer.from(JSON.stringify({ nonce: "ab".repeat(32) })).toString("base64url")}.signature`;
vi.mock("expo-web-browser", () => ({ maybeCompleteAuthSession: () => {} }));
vi.mock("expo-crypto", () => ({ getRandomBytesAsync: async () => new Uint8Array(32).fill(171) }));
vi.mock("expo-apple-authentication", () => ({
  isAvailableAsync: async () => true, AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
  signInAsync: async () => { ui.sheets += 1; return { identityToken: idToken(), user: "apple-user", fullName: {} }; },
  AppleAuthenticationButton: "AppleButton", AppleAuthenticationButtonType: { CONTINUE: 0 }, AppleAuthenticationButtonStyle: { WHITE: 0, BLACK: 1 },
}));
vi.mock("expo-auth-session", () => ({
  makeRedirectUri: ({ scheme, path }: { scheme: string; path: string }) => `${scheme}://${path}`,
  fetchDiscoveryAsync: async () => ({}), ResponseType: { IdToken: "id_token", Code: "code" },
  AuthRequest: class {
    state = "st"; codeVerifier = "verifier";
    constructor(private asked: { redirectUri: string; responseType: string }) {}
    async promptAsync() {
      ui.sheets += 1;
      return this.asked.responseType === "id_token" ? { type: "success", params: { id_token: idToken() } }
        : { type: "success", params: { code: "one-use", state: "st" }, url: `${this.asked.redirectUri}?code=one-use&state=st` };
    }
  },
}));
vi.mock("@react-native-google-signin/google-signin", () => ({
  GoogleSignin: {
    configure: () => {}, hasPlayServices: async () => true, signOut: async () => null,
    signIn: async () => { ui.sheets += 1; return { type: "success", data: { serverAuthCode: "one-use" } }; },
  },
  statusCodes: {},
}));

const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
const session = () => ({ token: randomUUID(), refreshToken: randomUUID(), user: { id: "u1", email: "u@example.invalid", name: "U" }, tenant: { id: "t1" } });
/** As the server answers (middleware/error.ts of the platform). */
const question = (handle: string) => answer({ code: "SECOND_STEP_REQUIRED", error: "Enter the code.", details: { secondStepHandle: handle } }, 403);

const ways = [
  ["ios", "apple", "/auth/apple/mobile"], ["ios", "google", "/auth/google/mobile"], ["ios", "github", "/auth/github/mobile"],
  ["android", "google", "/auth/google/mobile/code"], ["android", "github", "/auth/github/mobile"],
] as const;
const cases = ways.flatMap(way => (["login", "register"] as const).map(page => [...way, page] as const));

describe.each(cases)("%s, %s (%s) on the page %s", (os, provider, path, page) => {
  let next: unknown[], sent: { path: string; body: any }[], handle: string;
  let screen: any, store: any, words: any;

  const has = (key: string) => screen.texts().some((line: string) => line.includes(words.t(key)));
  const asked = () => has("secondStep.title");
  const press = () => provider === "apple" ? screen.all().find((n: any) => n.type === "AppleButton").props.onPress()
    : screen.press(words.t(provider === "google" ? "auth.continueWithGoogle" : "auth.continueWithGithub"));
  const type = (value: string) => screen.all().filter((n: any) => n.type === "TextInput").at(-1).props.onChangeText(value);
  const submit = async (reply?: unknown) => {
    if (reply !== undefined) next.push(reply);
    screen.all().filter((n: any) => n.type === "Pressable" && n.props.accessibilityLabel === words.t("auth.signIn")).at(-1).props.onPress();
    await screen.settle();
  };
  const ask = async (id: string) => {
    next.push(question(id));
    press();
    await vi.waitFor(() => { expect(asked()).toBe(true); });
  };
  /** Nobody is signed in: nothing in the store, no page opened, nothing loaded, and the handle written nowhere. */
  const nobody = () => {
    expect(store.getState()).toMatchObject({ token: null, refreshToken: null, user: null });
    expect(ui.went).toEqual([]);
    expect(sent.map(r => r.path).filter(p => p !== path && p !== "/auth/second-step")).toEqual([]);
    expect(ui.written.join("\n")).not.toContain(handle);
  };

  beforeEach(async () => {
    Object.assign(ui, { os, path: `/${page}`, went: [], written: [], sheets: 0 });
    ui.back.clear();
    vi.resetModules();
    vi.stubEnv("EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID", "test.apps.googleusercontent.com");
    vi.stubEnv("EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID", "web.apps.googleusercontent.com");
    vi.stubEnv("EXPO_PUBLIC_GITHUB_CLIENT_ID", "github-client");
    next = []; sent = []; handle = randomUUID();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      sent.push({ path: String(url).replace(/^.*\/api\/v1/, ""), body: init.body ? JSON.parse(init.body) : undefined });
      const value = next.shift();
      if (value === undefined) throw new TypeError("Network request failed");
      return value;
    }));
    const Page = (page === "login" ? await import("../app/(auth)/login") : await import("../app/(auth)/register")).default;
    const { SignInFrame } = await import("../components/SignInFrame");
    const { mountScreen } = await import("./screenMount");
    words = await import("./i18n");
    words.setLocale("en", { persist: false });
    store = (await import("./store")).useAppStore;
    store.getState().clearAuth();
    screen = mountScreen(() => createElement(SignInFrame, null, createElement(Page)));
    if (page === "register") screen.press(words.t("register.agreeA11y"));
    await ask(handle);
  });
  afterEach(() => { screen.unmount(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("asks for the code, signs nobody in before it, and signs in with the right one", async () => {
    expect(sent.map(r => r.path)).toEqual([path]);
    nobody();
    type("123456");
    const given = session();
    await submit(answer(given));
    expect(sent[1]).toEqual({ path: "/auth/second-step", body: { handle, code: "123456" } });
    expect(store.getState()).toMatchObject({ token: given.token, refreshToken: given.refreshToken, tenantId: "t1" });
    expect(ui.went).toEqual(["/chat"]);
    expect(ui.sheets).toBe(1);
  });

  it("stays after a wrong code and without a network, and takes a recovery code", async () => {
    type("111111");
    await submit(answer({ code: "SECOND_STEP_WRONG", error: "raw" }, 400));
    expect(has("secondStep.wrong")).toBe(true);
    nobody();
    type("222222");
    await submit();
    expect(has("common.networkError")).toBe(true);
    nobody();
    screen.press(words.t("secondStep.useRecovery"));
    type("ABCD-EF12");
    await submit(answer(session()));
    expect(sent.at(-1)!.body).toEqual({ handle, code: "ABCD-EF12" });
    expect(store.getState().token).not.toBeNull();
  });

  it("goes back to the page when it ran out: it says so, and the button works again", async () => {
    type("123456");
    await submit(answer({ code: "SECOND_STEP_EXPIRED", error: "raw" }, 400));
    expect(asked()).toBe(false);
    expect(has("secondStep.expired")).toBe(true);
    nobody();
    await ask(randomUUID());
    expect(ui.sheets).toBe(2);
  });

  it.each(["the button", "the back key"])("%s ends it: a late session signs nobody in, and the provider can be asked again", async how => {
    type("123456");
    let release!: (value: unknown) => void;
    await submit(new Promise(done => { release = done; }));
    if (how === "the button") screen.press(words.t("closedAccount.back"));
    else expect([...ui.back].map(run => run())).toEqual([true]);
    release(answer(session()));
    await screen.settle();
    expect(asked()).toBe(false);
    expect(screen.texts().some((line: string) => line.startsWith("■"))).toBe(false);
    nobody();
    await ask(randomUUID());
  });

  it("asks nothing when the server gives the session at once", async () => {
    screen.press(words.t("closedAccount.back"));
    await screen.settle();
    sent.length = 0;
    const given = session();
    next.push(answer(given));
    press();
    await vi.waitFor(() => { screen.all(); expect(store.getState().token).toBe(given.token); });
    expect(asked()).toBe(false);
    expect(sent.map(r => r.path)).toEqual([path]);
  });
});
