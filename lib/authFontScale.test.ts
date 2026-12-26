import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";

vi.mock("react-native", () => ({
  I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "android" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { setLocale, t } from "./i18n";
import { getPalette } from "./palette";

type Props = Record<string, any>;
type Node = { type: string; props: Props; children: unknown[]; key?: string };
type OS = "android" | "ios" | "web";
const paths = {
  LoginScreen: "app/(auth)/login.tsx",
  RegisterScreen: "app/(auth)/register.tsx",
  ForgotPasswordScreen: "app/(auth)/forgot-password.tsx",
  Button: "components/Button.tsx",
  AiDisclosureLink: "components/AiDisclosureLink.tsx",
} as const;
type Name = keyof typeof paths;
const repo = new URL("../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, repo), "utf8");
const sources = Object.fromEntries(Object.entries(paths).map(([name, path]) => [name, source(path)])) as Record<Name, string>;
const scales = [1, 1.5, 2, 1.5, 1, 1];
const locales = ["en", "tr", "ar"] as const;
const colors = getPalette("dark");
const prefixes = ["login-subtitle", "login-forgot", "login-footer", "button-label", "ai-disclosure"];

function compile(name: Name, text = sources[name]) {
  const file = ts.createSourceFile(paths[name], text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = file.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!fn) throw Error(`Missing actual component ${name}`);
  return ts.transpileModule(fn.getText(file), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
  } }).outputText;
}
const compiled = Object.fromEntries(Object.keys(paths).map(name => [name, compile(name as Name)])) as Record<Name, string>;
function element(type: string, original: Props | null, ...children: unknown[]): Node {
  const { key, ...props } = original ?? {};
  return { type, props, children, ...(key == null ? {} : { key: String(key) }) };
}
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("type" in value)) return [];
  const node = value as Node;
  return [node, ...node.children.flatMap(nodes), ...nodes(node.props.trailing)];
}
function content(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(content).join("");
  return value && typeof value === "object" && "children" in value ? content((value as Node).children) : "";
}
function one(tree: Node, predicate: (node: Node) => boolean) {
  const matches = nodes(tree).filter(predicate);
  expect(matches).toHaveLength(1);
  return matches[0];
}
// Keep all styles, props, copy and node positions. Only the five authorized
// leaf keys are normalized; callback source is compared without invoking it.
function stable(value: unknown): unknown {
  if (typeof value === "function") return value.toString();
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key, val]) =>
    !(key === "key" && typeof val === "string" && prefixes.some(prefix => val.startsWith(prefix + "-")))).map(([key, val]) => [key, stable(val)]));
}

// Actual component bodies and event closures; this is not a React reconciler.
// Simulated hook updates cannot prove Android emits Dimensions events or that
// native glyph measurement, focus, selection and scroll position are correct.
const disclosureHook = ts.transpileModule(source("lib/useDisclosureLink.ts").replace(/^import .*$/gm, "").replace("export function", "function"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture(name: Name, os: OS = "android", initial: unknown[] = [], code = compiled[name]) {
  const values = [...initial];
  let cursor = 0, fontScale = 1;
  const calls = {
    login: vi.fn(), register: vi.fn(), forgotPassword: vi.fn(), loginWithApple: vi.fn(),
    loginWithGoogle: vi.fn(), loginWithGithub: vi.fn(), setAuth: vi.fn(), replace: vi.fn(),
    openExternalUrl: vi.fn(), impactAsync: vi.fn(async () => {}), onPress: vi.fn(),
  };
  const alert = vi.fn();
  let blur = () => {};
  const navigation = { isFocused: () => true, addListener: (_: string, leave: () => void) => {
    blur = leave;
    return () => {};
  } };
  // Keep hook state separate from the form field snapshots.
  const useDisclosureLink = runInNewContext(disclosureHook + "\nuseDisclosureLink;", {
    useT: () => t, useState: (v: number) => [v, () => {}],
    useRef: (current: unknown) => ({ current }), useEffect: (effect: () => void) => effect(),
    useAppStore: () => 1, getAuthSessionSnapshot: () => ({ generation: 1 }),
    openExternalUrl: calls.openExternalUrl, Alert: { alert },
  });
  const dimensions = vi.fn(() => ({ width: 390, height: 844, scale: 3, fontScale }));
  const render = runInNewContext(`${code}\n${name};`, {
    exports: {}, element, Fragment: "Fragment", I18nManager: { isRTL: false }, Platform: { OS: os },
    useRevealAboveKeyboard: () => ({ section: {} }), useWindowDimensions: dimensions, useTheme: () => ({ colors }), useT: () => t,
    useState: (value: unknown) => {
      const slot = cursor++;
      if (!(slot in values)) values[slot] = value;
      return [values[slot], (next: unknown) => { values[slot] = typeof next === "function" ? next(values[slot]) : next; }];
    },
    useNavigation: () => navigation, useDisclosureLink,
    useOpenChat: () => () => calls.replace("/chat"),
    useRef: (value: unknown) => ({ current: value }), useEffect: () => {},
    useAppStore: (select: (value: unknown) => unknown) => select({ setAuth: calls.setAuth }),
    api: calls, openExternalUrl: calls.openExternalUrl, radii: { sm: 8, lg: 16 },
    Haptics: { impactAsync: calls.impactAsync, ImpactFeedbackStyle: { Light: "light" } },
    ...Object.fromEntries(["View", "Text", "ScrollView", "KeyboardAvoidingView", "Pressable", "Link", "Button", "Input", "Icon", "MeshBackground", "HelmetLogo", "OAuthButtonRow", "AiDisclosureLink", "AccountDeletionNotice", "ActivityIndicator"].map(type => [type, type])),
  }, { timeout: 1000 }) as (props: Props) => Node;
  return {
    values, calls, dimensions, alert, blur: () => blur(),
    render: (scale = 1, props: Props = {}) => { cursor = 0; fontScale = scale; return render(props); },
  };
}
function targetNodes(name: Name, tree: Node): Node[] {
  if (name === "LoginScreen") return [
    one(tree, node => node.type === "Text" && node.children.includes(t("auth.commandCenterSubtitle"))),
    one(tree, node => node.type === "Link" && node.props.href === "/(auth)/forgot-password"),
    one(tree, node => node.type === "Text" && node.children.includes(t("auth.dontHaveAccount"))),
  ];
  return [one(tree, node => node.type === "Text")];
}
function assertKeys(name: Name, tree: Node, scale: number, os: OS) {
  const targets = targetNodes(name, tree);
  const expected = name === "LoginScreen" ? prefixes.slice(0, 3) : [name === "Button" ? prefixes[3] : prefixes[4]];
  targets.forEach((node, i) => {
    expect(node.key).toBe(os === "android" ? `${expected[i]}-${scale}` : undefined);
    expect(node.props.key).toBeUndefined();
    expect(node.props.numberOfLines).toBeUndefined();
    expect(node.props.allowFontScaling).toBeUndefined();
    expect(node.props.maxFontSizeMultiplier).toBeUndefined();
  });
  expect(nodes(tree).filter(node => node.key !== undefined)).toEqual(os === "android" ? targets : []);
}
const noEffects = (calls: ReturnType<typeof fixture>["calls"]) => Object.values(calls).forEach(call => expect(call).not.toHaveBeenCalled());
afterEach(() => setLocale("en", { persist: false }));

describe("auth policy links", () => {
  it("keeps the registration footer and legal text on one pending link", async () => {
    const form = fixture("RegisterScreen");
    const tree = form.render();
    const terms = one(tree, n => n.props.onPress && content(n) === t("register.terms"));
    const footer = fixture("AiDisclosureLink");
    const link = footer.render(1, one(tree, n => n.type === "AiDisclosureLink").props);
    form.calls.openExternalUrl.mockResolvedValue(true);
    await Promise.all([terms.props.onPress(), link.props.onPress()]);
    expect(form.calls.openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://braavolabs.com/terms");
    expect(footer.calls.openExternalUrl).not.toHaveBeenCalled();
    await link.props.onPress();
    expect(form.calls.openExternalUrl).toHaveBeenLastCalledWith("https://braavolabs.com/privacy");
  });

  it.each([
    ["RegisterScreen", "register.terms", "terms"],
    ["RegisterScreen", "register.privacyPolicy", "privacy"],
    ["AiDisclosureLink", "auth.aiDisclosure", "privacy"],
  ] as const)("%s %s retries the original URL without accepting or submitting", async (name, label, path) => {
    const f = fixture(name, "ios");
    const link = one(f.render(), node => node.props.onPress && content(node) === t(label));
    f.calls.openExternalUrl.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    const state = [...f.values];
    await Promise.all([link.props.onPress(), link.props.onPress()]);
    expect(link.props.accessibilityRole).toBe("link");
    expect(f.calls.openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://braavolabs.com/" + path);
    expect(f.alert).toHaveBeenCalledOnce();
    expect(f.alert.mock.calls[0][1]).toBe(t("common.linkFailed"));
    const retry = f.alert.mock.calls[0][2][1].onPress;
    await retry();
    expect(f.calls.openExternalUrl.mock.calls[1]).toEqual(f.calls.openExternalUrl.mock.calls[0]);
    f.blur();
    await f.alert.mock.calls[1][2][1].onPress();
    expect(f.calls.openExternalUrl).toHaveBeenCalledTimes(2);
    expect(f.calls.register).not.toHaveBeenCalled();
    expect(f.calls.login).not.toHaveBeenCalled();
    expect(f.values).toEqual(state);
  });
});

describe("Android-only auth leaf Text font-scale invalidation", () => {
  const matrix = locales.flatMap(locale => (["android", "ios", "web"] as const).flatMap(os =>
    (["LoginScreen", "Button", "AiDisclosureLink"] as const).map(name => ({ locale, os, name }))));
  it.each(matrix)("$name/$locale/$os changes only authorized leaf identities", ({ locale, os, name }) => {
    setLocale(locale, { persist: false });
    const f = fixture(name, os);
    let baseline: unknown;
    const seenKeys: (string | undefined)[][] = [];
    for (const scale of scales) {
      const tree = f.render(scale, { children: t("auth.signIn"), onPress: f.calls.onPress });
      assertKeys(name, tree, scale, os);
      const snapshot = stable(tree);
      if (baseline === undefined) baseline = snapshot;
      else expect(snapshot).toEqual(baseline);
      seenKeys.push(targetNodes(name, tree).map(node => node.key));
      noEffects(f.calls);
    }
    expect(f.dimensions).toHaveBeenCalledTimes(scales.length);
    expect(seenKeys[4]).toEqual(seenKeys[5]);
    if (os === "android") expect(seenKeys[1]).not.toEqual(seenKeys[2]);
  });

  it.each(prefixes)("detects removing only %s from the actual JSX", prefix => {
    const name: Name = prefix.startsWith("login-") ? "LoginScreen" : prefix === "button-label" ? "Button" : "AiDisclosureLink";
    const original = sources[name];
    const lines = original.split("\n").filter(line => line.includes("key=") && line.includes(prefix + "-"));
    expect(lines).toHaveLength(1);
    const changed = original.replace(lines[0], "");
    expect(changed).not.toBe(original);
    const f = fixture(name, "android", [], compile(name, changed));
    expect(() => assertKeys(name, f.render(1.5, { children: t("auth.signIn") }), 1.5, "android")).toThrow();
  });

  it("does not manufacture an update when the supplied Dimensions fontScale stays unchanged", () => {
    const f = fixture("LoginScreen");
    expect(targetNodes("LoginScreen", f.render(1)).map(node => node.key))
      .toEqual(targetNodes("LoginScreen", f.render(1)).map(node => node.key));
  });
});

describe("auth form and shared-consumer preservation", () => {
  const cases = locales.flatMap(locale => ([false, true] as const).flatMap(loading => [
    { locale, name: "LoginScreen" as const, initial: ["fixture@example.invalid", "Synthetic-password-1!", true, "Fixture error", loading], inputCount: 2, sent: false },
    { locale, name: "RegisterScreen" as const, initial: ["Fixture Name", "Fixture Workspace", "fixture@example.invalid", "Synthetic-password-1!", true, true, "Fixture error", loading], inputCount: 4, sent: false },
    ...[false, true].map(sent => ({ locale, name: "ForgotPasswordScreen" as const, initial: ["fixture@example.invalid", loading, sent, "Fixture error"], inputCount: sent ? 0 : 1, sent })),
  ]));
  it.each(cases)("$name/$locale loading and sent=$sent remain intact", ({ locale, name, initial, inputCount, sent }) => {
    setLocale(locale, { persist: false });
    const f = fixture(name, "android", initial);
    let baseline: unknown;
    for (const scale of scales) {
      const tree = f.render(scale), all = nodes(tree);
      expect(f.values).toEqual(initial);
      expect(all.filter(node => node.type === "Input")).toHaveLength(inputCount);
      expect(all.filter(node => node.type === "AiDisclosureLink")).toHaveLength(name === "ForgotPasswordScreen" ? 0 : 1);
      expect(all.filter(node => node.type === "OAuthButtonRow")).toHaveLength(name === "ForgotPasswordScreen" ? 0 : 1);
      const button = one(tree, node => node.type === "Button");
      expect(content(button)).toBe(t(name === "LoginScreen" ? "auth.signIn" : name === "RegisterScreen" ? "register.createWorkspace" : sent ? "forgot.resend" : "forgot.sendButton"));
      expect(button.props.loading).toBe(sent ? undefined : initial[name === "LoginScreen" ? 4 : name === "RegisterScreen" ? 7 : 1]);
      if (name !== "ForgotPasswordScreen") {
        const password = one(tree, node => node.type === "Input" && node.props.icon === "lock");
        expect(password.props.value).toBe("Synthetic-password-1!");
        expect(password.props.secureTextEntry).toBe(false);
        expect(password.props.trailing.props.accessibilityLabel).toBe(t("auth.hidePassword"));
      }
      if (name === "RegisterScreen") expect(one(tree, node => node.props.accessibilityRole === "checkbox").props.accessibilityState).toEqual({ checked: true });
      if (sent) expect(content(tree)).toContain("fixture@example.invalid");
      const protectedTypes = ["View", "Stack", "Screen", "ScrollView", "KeyboardAvoidingView", "Input", "TextInput", "Pressable", "Button", "OAuthButtonRow", "AiDisclosureLink", "AccountDeletionNotice"];
      for (const node of all.filter(node => protectedTypes.includes(node.type))) expect(node.key).toBeUndefined();
      const snapshot = stable(tree);
      if (baseline === undefined) baseline = snapshot;
      else expect(snapshot).toEqual(baseline);
      noEffects(f.calls);
      const child = fixture("Button");
      const childTree = child.render(scale, { ...button.props, children: button.children });
      expect(childTree.key).toBeUndefined();
      if (!button.props.loading) assertKeys("Button", childTree, scale, "android");
      else expect(nodes(childTree).filter(node => node.type === "Text")).toHaveLength(0);
      noEffects(child.calls);
    }
  });

  it.each(locales)("%s retains disclosure and login navigation targets", locale => {
    setLocale(locale, { persist: false });
    const f = fixture("AiDisclosureLink");
    for (const scale of scales) {
      const tree = f.render(scale);
      expect(tree.props).toMatchObject({ cssInterop: false, accessibilityRole: "link", accessibilityLabel: t("auth.aiDisclosure") });
      expect(content(tree)).toBe(t("auth.aiDisclosure"));
      expect(one(tree, node => node.type === "Icon").props).toEqual({ name: "auto_awesome", size: 12, color: colors.textMuted });
      noEffects(f.calls);
      const login = fixture("LoginScreen").render(scale);
      expect(nodes(login).filter(node => node.type === "Link").map(node => [node.props.href, content(node)]))
        .toEqual([["/(auth)/forgot-password", t("auth.forgotPassword")], ["/(auth)/register", t("auth.createOne")]]);
    }
    f.render(1.5).props.onPress();
    expect(f.calls.openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://braavolabs.com/privacy");
  });

  it.each(["primary", "ghost", "danger"])("shared Button %s preserves disabled/loading and actions at every scale", variant => {
    for (const loading of [false, true]) for (const disabled of [false, true]) {
      const f = fixture("Button");
      for (const scale of scales) {
        const tree = f.render(scale, { children: "Fixture action", variant, loading, disabled, icon: "check", iconRight: "send", onPress: f.calls.onPress });
        expect(tree.props).toMatchObject({ cssInterop: false, disabled: loading || disabled, accessibilityRole: "button", accessibilityLabel: "Fixture action", accessibilityState: { disabled: loading || disabled, busy: loading } });
        expect(nodes(tree).filter(node => node.type === "Icon")).toHaveLength(loading ? 0 : 2);
        expect(nodes(tree).filter(node => node.type === "ActivityIndicator")).toHaveLength(loading ? 1 : 0);
        tree.props.onPress();
      }
      expect(f.calls.onPress).toHaveBeenCalledTimes(loading || disabled ? 0 : scales.length);
      expect(f.calls.impactAsync).toHaveBeenCalledTimes(loading || disabled ? 0 : scales.length);
    }
  });
});
