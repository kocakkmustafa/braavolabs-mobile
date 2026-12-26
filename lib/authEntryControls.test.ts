import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";

vi.mock("react-native", () => ({
  I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
import { SUPPORTED_LOCALES, setLocale, t, messageForOAuthCode, errorMessage, type Locale } from "./i18n";
import { getAuthSessionSnapshot, isAuthSessionCurrent } from "./store";
import { SessionChangedError } from "./api";

type Props = Record<string, unknown>;
type Element = { type: string; props: Props; children: unknown[] };
type Provider = "apple" | "google" | "github";
type Availability = Record<Provider, boolean>;
type OS = "ios" | "android";
const providers: Provider[] = ["apple", "google", "github"];
const repo = new URL("../", import.meta.url);
const source = (path: string) => ts.createSourceFile(path, readFileSync(new URL(path, repo), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function declaration(path: string, name: string) {
  const file = source(path);
  const found = file.statements.find(node =>
    ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === name)
    || (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(file) === name)));
  if (!found) throw Error(`Missing actual declaration: ${path}#${name}`);
  return found.getText(file);
}
function compile(text: string) {
  return ts.transpileModule(text, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
  } }).outputText;
}
const oauthCode = compile(`${declaration("components/OAuthButtonRow.tsx", "styles")}\n${declaration("components/OAuthButtonRow.tsx", "OAuthButtonRow")}`);
// Extract only the actual error class: importing oauth.ts would invoke Expo's
// maybeCompleteAuthSession. No provider module or native flow is executed here.
const OAuthError = runInNewContext(`${compile(declaration("lib/oauth.ts", "OAuthError"))}\nOAuthError;`, { exports: {} }) as
  new (provider: Provider, code: "canceled" | "unavailable" | "network" | "unknown", message: string) => Error;
const screenCode = {
  LoginScreen: compile(declaration("app/(auth)/login.tsx", "LoginScreen")),
  RegisterScreen: compile(declaration("app/(auth)/register.tsx", "RegisterScreen")),
};
const element = (type: string, props: Props | null, ...children: unknown[]): Element => ({ type, props: props ?? {}, children });
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("type" in value)) return [];
  const node = value as Element;
  return [node, ...node.children.flatMap(elements)];
}
function states(initial: unknown[] = []) {
  const values = [...initial];
  let index = 0;
  return {
    reset: () => { index = 0; },
    useState: (initialValue: unknown) => {
      const slot = index++;
      if (!(slot in values)) values[slot] = initialValue;
      return [values[slot], (next: unknown) => { values[slot] = typeof next === "function" ? next(values[slot]) : next; }];
    },
  };
}
afterEach(() => setLocale("en", { persist: false }));

// Actual component JSX and event closures, with controlled hooks/inert nodes.
// This tier proves source behavior, NOT RN mounting, native AX or OAuth success.
function oauthFixture(os: OS, availability: Availability, busy: Provider | null = null) {
  const state = states([busy]);
  const hooks: string[] = [];
  const events: string[] = [];
  const native = Object.fromEntries(providers.map(provider => [provider, vi.fn(async () => {
    events.push(`native:${provider}`);
    return { provider, fixture: true };
  })])) as Record<Provider, ReturnType<typeof vi.fn>>;
  const parent = Object.fromEntries(providers.map(provider => [provider, vi.fn(async () => { events.push(`parent:${provider}`); })])) as Record<Provider, ReturnType<typeof vi.fn>>;
  const onError = vi.fn();
  const impact = vi.fn(async () => { events.push("haptic"); });
  const render = runInNewContext(`${oauthCode}\nOAuthButtonRow;`, {
    exports: {}, element, Fragment: "Fragment", StyleSheet: { create: (value: unknown) => value },
    useTheme: () => { hooks.push("theme"); return { colors: {}, isDark: true }; },
    useT: () => { hooks.push("translation"); return t; },
    useState: (value: unknown) => { hooks.push("state"); return state.useState(value); },
    useRef: (value: unknown) => ({ current: value }), useEffect: () => {},
    getAuthSessionSnapshot, isAuthSessionCurrent, SessionChangedError,
    Platform: { OS: os }, oauthAvailability: availability, OAuthError, messageForOAuthCode, errorMessage,
    Haptics: { impactAsync: impact, ImpactFeedbackStyle: { Light: "light" } },
    signInWithApple: native.apple, signInWithGoogle: native.google, signInWithGithub: native.github,
    AppleAuthentication: { AppleAuthenticationButton: "AppleButton", AppleAuthenticationButtonType: { CONTINUE: "continue" }, AppleAuthenticationButtonStyle: { WHITE: "white", BLACK: "black" } },
    ...Object.fromEntries(["View", "Text", "ActivityIndicator", "ProviderButton", "GoogleGlyph", "FontAwesome"].map(name => [name, name])),
  }) as (props: Props) => Element | null;
  const rerender = (showDivider?: boolean) => {
    state.reset(); hooks.length = 0;
    return render({ handlers: { onApple: parent.apple, onGoogle: parent.google, onGithub: parent.github, onError }, ...(showDivider === undefined ? {} : { showDivider }) });
  };
  return { rerender, native, parent, onError, impact, hooks, events };
}
function providerNodes(tree: Element | null) {
  return elements(tree).filter(node => node.type === "AppleButton" || node.type === "ProviderButton");
}
function providerButton(tree: Element | null, provider: Provider) {
  const found = providerNodes(tree).filter(node => provider === "apple" ? node.type === "AppleButton" : node.props.label === t(provider === "google" ? "auth.continueWithGoogle" : "auth.continueWithGithub"));
  expect(found).toHaveLength(1);
  return found[0];
}
const matrix = (["ios", "android"] as const).flatMap(os => Array.from({ length: 8 }, (_, mask) =>
  [false, true].map(showDivider => ({ os, mask, showDivider,
    availability: { apple: !!(mask & 1), google: !!(mask & 2), github: !!(mask & 4) } })))).flat();

describe("actual OAuth row provider visibility", () => {
  it("uses the official full-color Google image within the white labeled sign-in button", () => {
    const logo = readFileSync(new URL("../assets/google-g.png", import.meta.url));
    expect(logo.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect([logo.readUInt32BE(16), logo.readUInt32BE(20)]).toEqual([200, 204]);

    const glyph = runInNewContext(`${compile(`${declaration("components/OAuthButtonRow.tsx", "styles")}\n${declaration("components/OAuthButtonRow.tsx", "GoogleGlyph")}`)}\nGoogleGlyph;`, {
      exports: {}, element, StyleSheet: { create: (value: unknown) => value }, Image: "Image", Platform: { OS: "android" },
      require: (path: string) => path,
    }) as () => Element;
    expect(glyph()).toMatchObject({
      type: "Image",
      props: { source: "../assets/google-g.png", resizeMode: "contain", style: { width: 20, height: 20 } },
    });

    setLocale("tr", { persist: false });
    const google = providerButton(oauthFixture("android", { apple: false, google: true, github: false }).rerender(), "google");
    expect(google.props).toMatchObject({ label: t("auth.continueWithGoogle"), background: "#ffffff", textColor: "#1f1f1f", googleBrand: true });
    expect(readFileSync(new URL("../assets/fonts/GoogleSans-OFL.txt", import.meta.url), "utf8")).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(readFileSync(new URL("../assets/fonts/GoogleSans-Medium.ttf", import.meta.url)).byteLength).toBeGreaterThan(100_000);
    expect(readFileSync(new URL("../app/_layout.tsx", import.meta.url), "utf8")).toContain('GoogleSans_500Medium: require("../assets/fonts/GoogleSans-Medium.ttf")');

    for (const os of ["ios", "android"] as const) {
      const button = runInNewContext(`${compile(`${declaration("components/OAuthButtonRow.tsx", "styles")}\n${declaration("components/OAuthButtonRow.tsx", "ProviderButton")}`)}\nProviderButton;`, {
        exports: {}, element, StyleSheet: { create: (value: unknown) => value }, Platform: { OS: os },
        Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", View: "View", Text: "Text", Fragment: "Fragment",
      }) as (props: Props) => Element;
      const rendered = button({ ...google.props, icon: "official-logo", loading: false, onPress: () => {} });
      const buttonStyle = Object.assign({}, ...(rendered.props.style as (state: { pressed: boolean }) => object[])({ pressed: false }));
      expect(buttonStyle).toMatchObject({ borderWidth: 1, borderColor: "#747775", paddingHorizontal: os === "ios" ? 16 : 12, gap: os === "ios" ? 12 : 10 });
      const label = elements(rendered).find(node => node.type === "Text");
      expect(label).toBeDefined();
      const labelStyle = Object.assign({}, ...(label!.props.style as object[]));
      expect(labelStyle).toMatchObject({ fontFamily: "GoogleSans_500Medium", fontSize: 14, fontWeight: "500", lineHeight: 20, color: "#1f1f1f" });

      const github = button({ label: t("auth.continueWithGithub"), background: "#1f2328", textColor: "#ffffff", icon: "github", loading: false, onPress: () => {} });
      const githubStyle = Object.assign({}, ...(github.props.style as (state: { pressed: boolean }) => object[])({ pressed: false }));
      expect(githubStyle).not.toHaveProperty("borderWidth");
      const githubLabel = elements(github).find(node => node.type === "Text");
      expect(Object.assign({}, ...(githubLabel!.props.style as object[]))).toMatchObject({ fontFamily: "Inter_600SemiBold", fontSize: 15 });
    }
  });

  it.each(matrix)("$os availability=$mask divider=$showDivider", ({ os, availability, showDivider }) => {
    const f = oauthFixture(os, availability);
    const tree = f.rerender(showDivider);
    expect(f.hooks).toEqual(["theme", "translation", "state"]);
    const expected = [
      ...(os === "ios" && availability.apple ? ["apple"] : []),
      ...(availability.google ? ["google"] : []), ...(availability.github ? ["github"] : []),
    ];
    if (expected.length === 0) expect(tree).toBeNull();
    else {
      expect(tree?.type).toBe("View");
      expect(providerNodes(tree).map(node => node.type === "AppleButton" ? "apple" : node.props.label === t("auth.continueWithGoogle") ? "google" : "github")).toEqual(expected);
      expect(elements(tree).filter(node => node.type === "Text" && node.children.join("") === t("auth.orDivider"))).toHaveLength(showDivider ? 1 : 0);
      const apple = providerNodes(tree).find(node => node.type === "AppleButton");
      if (apple) expect(apple.props).toMatchObject({ buttonType: "continue", cornerRadius: 12, style: { width: "100%", height: 50 } });
    }
    for (const provider of providers) {
      expect(f.native[provider]).not.toHaveBeenCalled();
      expect(f.parent[provider]).not.toHaveBeenCalled();
    }
    expect(f.impact).not.toHaveBeenCalled();
    expect(f.onError).not.toHaveBeenCalled();
  });

  it("keeps all hooks and the default divider when providers become visible", () => {
    const availability = { apple: true, google: false, github: false };
    const f = oauthFixture("android", availability);
    expect(f.rerender()).toBeNull();
    expect(f.hooks).toEqual(["theme", "translation", "state"]);
    availability.google = true;
    const tree = f.rerender();
    expect(f.hooks).toEqual(["theme", "translation", "state"]);
    expect(providerNodes(tree)).toHaveLength(1);
    expect(elements(tree).filter(node => node.type === "Text" && node.children.join("") === t("auth.orDivider"))).toHaveLength(1);
  });

  it.each(providers)("%s forwards the actual flow result after haptics and clears busy", async provider => {
    const f = oauthFixture("ios", { apple: true, google: true, github: true });
    const onPress = providerButton(f.rerender(), provider).props.onPress as () => Promise<void>;
    const pending = onPress();
    const busyTree = f.rerender();
    if (provider === "apple") expect(elements(busyTree).filter(node => node.type === "ActivityIndicator")).toHaveLength(1);
    else expect(providerButton(busyTree, provider).props.loading).toBe(true);
    await pending;
    expect(f.events).toEqual(["haptic", `native:${provider}`, `parent:${provider}`]);
    expect(f.native[provider]).toHaveBeenCalledTimes(1);
    expect(f.parent[provider]).toHaveBeenCalledExactlyOnceWith({ provider, fixture: true });
    expect(f.onError).not.toHaveBeenCalled();
    const settled = providerButton(f.rerender(), provider);
    if (provider !== "apple") expect(settled.props.loading).toBe(false);
  });

  it.each(providers)("busy=%s blocks every still-rendered provider handler", async busy => {
    const f = oauthFixture("ios", { apple: true, google: true, github: true }, busy);
    for (const button of providerNodes(f.rerender())) await (button.props.onPress as () => Promise<void>)();
    for (const provider of providers) { expect(f.native[provider]).not.toHaveBeenCalled(); expect(f.parent[provider]).not.toHaveBeenCalled(); }
    expect(f.impact).not.toHaveBeenCalled();
  });

  it.each(["canceled", "unavailable", "network", "unknown"] as const)("preserves typed %s error handling without raw text", async code => {
    setLocale("tr", { persist: false });
    const f = oauthFixture("android", { apple: false, google: true, github: false });
    f.native.google.mockRejectedValueOnce(new OAuthError("google", code, "RAW_PROVIDER_DETAIL"));
    await (providerButton(f.rerender(), "google").props.onPress as () => Promise<void>)();
    if (code === "canceled") expect(f.onError).not.toHaveBeenCalled();
    else expect(f.onError).toHaveBeenCalledExactlyOnceWith("google", messageForOAuthCode(code));
    expect(f.parent.google).not.toHaveBeenCalled();
    expect(providerButton(f.rerender(), "google").props.loading).toBe(false);
  });

  it.each([503, null])("preserves safe parent-error mapping for %s", async status => {
    setLocale("ar", { persist: false });
    const f = oauthFixture("android", { apple: false, google: false, github: true });
    const error = status === null ? Error("RAW_PARENT_DETAIL") : { status, message: "RAW_PARENT_DETAIL" };
    f.parent.github.mockRejectedValueOnce(error);
    await (providerButton(f.rerender(), "github").props.onPress as () => Promise<void>)();
    expect(f.onError).toHaveBeenCalledExactlyOnceWith("github", errorMessage(error, t("oauth.signInFailed")));
    expect(providerButton(f.rerender(), "github").props.loading).toBe(false);
  });
});

const passwordLabels: Record<Locale, readonly [string, string]> = {
  it: ["Mostra password", "Nascondi password"], ko: ["비밀번호 표시", "비밀번호 숨기기"],
  id: ["Tampilkan kata sandi", "Sembunyikan kata sandi"], pl: ["Pokaż hasło", "Ukryj hasło"],
  hi: ["पासवर्ड दिखाएँ", "पासवर्ड छिपाएँ"], "zh-Hans": ["显示密码", "隐藏密码"],
"pt-BR": ["Mostrar senha","Ocultar senha"],
"ja": ["パスワードを表示","パスワードを非表示"],
  en: ["Show password", "Hide password"], tr: ["Şifreyi göster", "Şifreyi gizle"],
  "es-419": ["Mostrar contraseña", "Ocultar contraseña"], de: ["Passwort anzeigen", "Passwort ausblenden"],
  fr: ["Afficher le mot de passe", "Masquer le mot de passe"], ar: ["إظهار كلمة المرور", "إخفاء كلمة المرور"],
};
function screenFixture(name: keyof typeof screenCode, os: OS, locale: Locale) {
  setLocale(locale, { persist: false });
  const state = states();
  const calls = { login: vi.fn(), register: vi.fn(), loginWithApple: vi.fn(), loginWithGoogle: vi.fn(), loginWithGithub: vi.fn(), setAuth: vi.fn(), replace: vi.fn(), openExternalUrl: vi.fn() };
  const render = runInNewContext(`${screenCode[name]}\n${name};`, {
    exports: {}, element, Fragment: "Fragment", useState: state.useState, useTheme: () => ({ colors: {} }), useT: () => t,
    useRef: (value: unknown) => ({ current: value }), useEffect: () => {},
    getAuthSessionSnapshot, isAuthSessionCurrent, SessionChangedError,
    useNavigation: () => ({}), useDisclosureLink: () => ({ openPrivacy: vi.fn(), openTerms: vi.fn() }),
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
    useRevealAboveKeyboard: () => ({ section: {} }), Platform: { OS: os }, useOpenChat: () => () => calls.replace("/chat"),
    useAppStore: (select: (value: unknown) => unknown) => select({ setAuth: calls.setAuth }),
    api: calls, openExternalUrl: calls.openExternalUrl, radii: { sm: 8 },
    ...Object.fromEntries(["View", "Text", "ScrollView", "KeyboardAvoidingView", "Pressable", "Link", "Button", "Input", "Icon", "MeshBackground", "HelmetLogo", "OAuthButtonRow", "AiDisclosureLink", "AccountDeletionNotice"].map(value => [value, value])),
  }) as () => Element;
  const rerender = () => { state.reset(); return elements(render()); };
  return { rerender, calls };
}

describe("actual auth password controls", () => {
  it.each(SUPPORTED_LOCALES)("%s owns both labels rather than using fallback", locale => {
    const external = ["pt-BR", "ja", "it", "ko", "id", "pl", "hi", "zh-Hans"].includes(locale);
    const file = source(external ? `lib/locales/${locale}.ts` : "lib/i18n.ts");
    const entries = file.statements.filter(ts.isVariableStatement).flatMap(statement => statement.declarationList.declarations);
    const dictionary = entries.find(entry => (external || entry.name.getText(file).toLowerCase() === (locale === "es-419" ? "es" : locale)))?.initializer;
    expect(dictionary && ts.isObjectLiteralExpression(dictionary)).toBe(true);
    if (!dictionary || !ts.isObjectLiteralExpression(dictionary)) throw Error("Missing literal dictionary");
    for (const [index, key] of ["auth.showPassword", "auth.hidePassword"].entries()) {
      const matches = dictionary.properties.filter((entry): entry is ts.PropertyAssignment => ts.isPropertyAssignment(entry) && ts.isStringLiteral(entry.name) && entry.name.text === key);
      expect(matches).toHaveLength(1);
      const value = matches[0].initializer;
      expect(ts.isStringLiteral(value)).toBe(true);
      if (!ts.isStringLiteral(value)) throw Error("Label must be literal");
      expect(value.text).toBe(passwordLabels[locale][index]);
    }
  });

  const cases = (["LoginScreen", "RegisterScreen"] as const).flatMap(screen => SUPPORTED_LOCALES.flatMap(locale =>
    (["ios", "android"] as const).map(os => ({ screen, locale, os }))));
  it.each(cases)("$screen / $locale / $os changes only visibility and its accessible action", ({ screen, locale, os }) => {
    const f = screenFixture(screen, os, locale);
    const initial = f.rerender();
    const password = initial.find(node => node.type === "Input" && node.props.icon === "lock")!;
    expect(password).toBeDefined();
    (password.props.onChangeText as (value: string) => void)("Synthetic-password-1!");
    const initialInputLabel = password.props.accessibilityLabel;
    for (const [step, visible] of [false, true, false].entries()) {
      const nodes = f.rerender();
      const input = nodes.find(node => node.type === "Input" && node.props.icon === "lock")!;
      expect(input.props.value).toBe("Synthetic-password-1!");
      expect(input.props.secureTextEntry).toBe(!visible);
      expect(input.props.autoComplete).toBe(screen === "LoginScreen" ? "password" : "new-password");
      expect(input.props.accessibilityLabel).toBe(initialInputLabel);
      const toggle = input.props.trailing as Element;
      expect(toggle.type).toBe("Pressable");
      expect(toggle.props.accessibilityRole).toBe("button");
      expect(toggle.props.accessibilityLabel).toBe(passwordLabels[locale][visible ? 1 : 0]);
      expect(toggle.props.hitSlop).toBe(12);
      const icon = elements(toggle).find(node => node.type === "Icon")!;
      expect(icon.props.name).toBe(visible ? "visibility_off" : "visibility");
      if (screen === "RegisterScreen") {
        const consent = nodes.find(node => node.type === "Pressable" && node.props.accessibilityRole === "checkbox")!;
        expect(consent.props.accessibilityState).toEqual({ checked: false });
      }
      for (const call of Object.values(f.calls)) expect(call).not.toHaveBeenCalled();
      if (step < 2) (toggle.props.onPress as () => void)();
    }
    for (const call of Object.values(f.calls)) expect(call).not.toHaveBeenCalled();
  });
});
