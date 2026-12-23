import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { URL } from "node:url";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined) } }));
vi.mock("./api", async (importOriginal) => ({
  ...await importOriginal<typeof import("./api")>(),
  api: {}, setApiRefreshHook: vi.fn(), setAuthSessionAccessor: vi.fn(), setOfflineModeAccessor: vi.fn(),
}));
const openBrowserAsync = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("expo-web-browser", () => ({ openBrowserAsync }));
vi.mock("./observability", () => ({ captureException: vi.fn() }));
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";
import { SUPPORTED_LOCALES, setLocale, t, type Locale } from "./i18n";
import { APPLE_ACCESS_REMOVAL_URL, dismissAccountDeletionNotice, showAccountDeletionNotice, useAccountDeletionNotice } from "./accountDeletionNotice";
import { openExternalUrl } from "./safeOpenUrl";

type Node = { type: string; props: Record<string, any>; children: unknown[] };
function flatten(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(flatten);
  if (!value || typeof value !== "object" || !("type" in value)) return [];
  const node = value as Node;
  return [node, ...node.children.flatMap(flatten)];
}
function text(nodes: Node[]) { return nodes.flatMap(node => node.children.filter(value => typeof value === "string")).join(" "); }
function actualFunction(path: string, name: string) {
  const source = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)!;
  return ts.transpileModule(fn.getText(source), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText;
}
const alert = vi.fn();
const noticeCode = actualFunction("../components/AccountDeletionNotice.tsx", "AccountDeletionNotice");
const loginCode = actualFunction("../app/(auth)/login.tsx", "LoginScreen");
function render(code: string, name: string, locale: Locale) {
  const context = {
    exports: {} as Record<string, () => Node>,
    element: (type: string, props: Record<string, any> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    ...Object.fromEntries(["Modal", "View", "ScrollView", "Text", "Button", "KeyboardAvoidingView", "MeshBackground", "HelmetLogo", "OAuthButtonRow", "AiDisclosureLink", "AccountDeletionNotice", "Input", "Pressable", "Icon", "Link"].map(name => [name, name])),
    useTheme: () => ({ colors: new Proxy({}, { get: (_target, key) => String(key) }) }),
    useReducedMotion: () => true,
    useT: () => t, useLocale: () => locale,
    Alert: { alert },
    useAccountDeletionNotice: Object.assign(
      (select: (state: ReturnType<typeof useAccountDeletionNotice.getState>) => unknown) => select(useAccountDeletionNotice.getState()),
      { getState: useAccountDeletionNotice.getState },
    ),
    dismissAccountDeletionNotice, APPLE_ACCESS_REMOVAL_URL, openExternalUrl,
    useAppStore: (select: (state: ReturnType<typeof useAppStore.getState>) => unknown) => select(useAppStore.getState()),
    useState: (value: unknown) => [value, vi.fn()], useWindowDimensions: () => ({ fontScale: 2 }),
    useRef: (value: unknown) => ({ current: value }), useEffect: () => {},
    getAuthSessionSnapshot, isAuthSessionCurrent,
    useRevealAboveKeyboard: () => ({ section: {} }), useRouter: () => ({ replace: vi.fn() }), Platform: { OS: "ios" }, radii: {},
  };
  runInNewContext(code, context);
  return context.exports[name === "LoginScreen" ? "default" : name]();
}
afterEach(() => { dismissAccountDeletionNotice(); setLocale("en", { persist: false }); vi.clearAllMocks(); });

describe("post-erasure Apple instructions survive private auth cleanup", () => {
  for (const locale of SUPPORTED_LOCALES) {
    it(`actual login remount and notice retain only the outcome: ${locale}`, async () => {
      setLocale(locale, { persist: false });
      useAppStore.getState().setAuth("PRIVATE_TOKEN", "PRIVATE_TENANT", { id: "PRIVATE_USER", email: "private@example.invalid", name: "Private" });
      useAppStore.getState().setChatMessages([{ content: "PRIVATE_CHAT" } as any]);
      showAccountDeletionNotice(true);
      useAppStore.getState().clearAuth();
      expect(useAppStore.getState().token).toBeNull();
      expect(useAppStore.getState().chatMessages).toEqual([]);
      for (let remount = 0; remount < 3; remount++) {
        expect(flatten(render(loginCode, "LoginScreen", locale)).some(node => node.type === "AccountDeletionNotice")).toBe(true);
        const nodes = flatten(render(noticeCode, "AccountDeletionNotice", locale));
        expect(text(nodes)).toContain(t("deleteAccount.appleAccessRemoval"));
        expect(text(nodes)).not.toMatch(/PRIVATE_|private@example/);
        expect(nodes.find(node => node.type === "Text" && node.props.accessibilityRole === "header")).toBeDefined();
        expect(nodes.find(node => node.type === "ScrollView")).toBeDefined();
        expect(nodes.filter(node => node.type === "Text").every(node => node.props.style.writingDirection === (locale === "ar" ? "rtl" : "ltr"))).toBe(true);
      }
      const nodes = flatten(render(noticeCode, "AccountDeletionNotice", locale));
      const buttons = nodes.filter(node => node.type === "Button");
      await buttons[0].props.onPress();
      expect(openBrowserAsync).toHaveBeenCalledExactlyOnceWith(APPLE_ACCESS_REMOVAL_URL);
      expect(useAccountDeletionNotice.getState()).toEqual({ appleAccessRemovalRequired: true });
      buttons[1].props.onPress();
      expect(render(noticeCode, "AccountDeletionNotice", locale)).toBeNull();
      expect(useAppStore.getState().token).toBeNull();
    });
  }
  it("keeps the notice open and offers a localized retry without repeating deletion", async () => {
    setLocale("tr", { persist: false });
    showAccountDeletionNotice(true);
    const nodes = flatten(render(noticeCode, "AccountDeletionNotice", "tr"));
    const open = nodes.find(node => node.type === "Button")!.props.onPress;
    openBrowserAsync.mockRejectedValueOnce(new Error("PRIVATE")).mockResolvedValueOnce({ type: "dismiss" });
    await Promise.all([open(), open()]);
    expect(openBrowserAsync).toHaveBeenCalledExactlyOnceWith(APPLE_ACCESS_REMOVAL_URL);
    expect(alert).toHaveBeenCalledExactlyOnceWith(t("deleteAccount.appleAccessLink"), "Bu bağlantı açılamadı.", [
      { text: t("common.cancel"), style: "cancel" },
      { text: t("common.retry"), onPress: expect.any(Function) },
    ]);
    const retry = alert.mock.calls[0][2][1].onPress;
    await retry();
    await retry();
    expect(openBrowserAsync).toHaveBeenCalledTimes(2);
    expect(alert).toHaveBeenCalledOnce();
    expect(useAccountDeletionNotice.getState()).toEqual({ appleAccessRemovalRequired: true });
  });

  it("ignores old help and dismiss actions even when a new notice has the same outcome", async () => {
    showAccountDeletionNotice(true);
    const nodes = flatten(render(noticeCode, "AccountDeletionNotice", "en"));
    const [help, dismiss] = nodes.filter(node => node.type === "Button");
    openBrowserAsync.mockResolvedValueOnce({ type: "locked" });
    const pending = help.props.onPress();
    dismissAccountDeletionNotice();
    showAccountDeletionNotice(true);
    await pending;
    expect(alert).not.toHaveBeenCalled();
    await help.props.onPress();
    dismiss.props.onPress();
    nodes.find(node => node.type === "Modal")!.props.onRequestClose();
    expect(openBrowserAsync).toHaveBeenCalledOnce();
    expect(useAccountDeletionNotice.getState()).toEqual({ appleAccessRemovalRequired: true });
  });

  it("non-Apple erasure shows completion without an Apple action", () => {
    showAccountDeletionNotice(false);
    const nodes = flatten(render(noticeCode, "AccountDeletionNotice", "en"));
    expect(text(nodes)).toContain(t("deleteAccount.completedBody"));
    expect(text(nodes)).not.toContain(t("deleteAccount.appleAccessRemoval"));
    expect(nodes.filter(node => node.type === "Button")).toHaveLength(1);
  });
  it("does not retain arbitrary response payloads or require an API for dismissal", () => {
    showAccountDeletionNotice({ appleId: "PRIVATE_APPLE_SUB" } as unknown as boolean);
    expect(useAccountDeletionNotice.getState()).toEqual({ appleAccessRemovalRequired: false });
    dismissAccountDeletionNotice();
    dismissAccountDeletionNotice();
    expect(useAccountDeletionNotice.getState()).toEqual({ appleAccessRemovalRequired: null });
  });
  it.each(["http://support.apple.com/102571", "https://user@support.apple.com/102571", "https://support.apple.com:444/102571", "https://support.apple.com.attacker.invalid/102571"])("rejects altered official destination %s", async url => {
    await openExternalUrl(url);
    expect(openBrowserAsync).not.toHaveBeenCalled();
  });
});
