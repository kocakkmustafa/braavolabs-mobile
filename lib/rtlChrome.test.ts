import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { DRAWER_LIST_ITEMS, isItemActive, isRouteActive } from "./drawer";
import { initials } from "./format";
import { LOCALE_OPTIONS } from "./localeRegistry";
import { directionWaits, layoutIsRtl } from "./layoutDirection";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
beforeAll(async () => { await useAppStore.persist.rehydrate(); });

const files = {
  DrawerHost: "../components/DrawerHost.tsx",
  BackHeader: "../components/BackHeader.tsx",
  MoreRow: "../components/MoreRow.tsx",
  BackButton: "../components/BackButton.tsx",
  SettingsScreen: "../app/settings/index.tsx",
  LanguageScreen: "../app/settings/language.tsx",
};
type Screen = keyof typeof files;
type Props = Record<string, any>;
type Element = { type: string; props: Props; children: unknown[] };
type Locale = (typeof SUPPORTED_LOCALES)[number];
type Mode = { locale: Locale; os: "ios" | "android" | "web"; rtl: boolean };
const modes: Mode[] = SUPPORTED_LOCALES.flatMap(locale => [false, true].flatMap(rtl =>
  (["ios", "android", "web"] as const).map(os => ({ locale, os, rtl }))));
const sources = Object.fromEntries(Object.entries(files).map(([name, path]) => {
  const text = readFileSync(new URL(path, import.meta.url), "utf8");
  return [name, ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)];
})) as Record<Screen, ts.SourceFile>;
const compiled = Object.fromEntries(Object.entries(sources).map(([name, source]) => {
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  if (!fn) throw new Error(`${name} source function missing`);
  const constants = source.statements.filter(node => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(d => ["OPTIONS", "LOCALE_LABELS", "PANEL_MIN_W", "DRAWER_BUTTON_INSET"].includes(d.name.getText(source))));
  return [name, ts.transpileModule([...constants, fn].map(node => node.getText(source)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment" },
  }).outputText];
})) as Record<Screen, string>;

function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !("type" in value)) return [];
  const el = value as Element;
  return [el, ...el.children.flatMap(nodes)];
}
const label = (el: Element) => el.children.filter(child => typeof child === "string" || typeof child === "number").join("");
function textNode(tree: Element, value: string) {
  const matches = nodes(tree).filter(el => el.type === "Text" && label(el) === value);
  expect(matches, `actual Text: ${value}`).toHaveLength(1);
  return matches[0];
}

// Actual source functions/JSX and closures are executed. RN primitives are Node
// records; native effects/API calls are explicit spies, not a device or UI mount.
function render(name: Screen, mode: Mode, props: Props = {}, options: Props = {}) {
  setLocale(mode.locale, { persist: false });
  const calls = {
    back: vi.fn(), push: vi.fn(), replace: vi.fn(), selection: vi.fn(), notification: vi.fn(),
    setLocale: vi.fn(), setAppearance: vi.fn(), approvals: vi.fn(), motion: vi.fn(), crashReports: vi.fn(),
    clearAuth: vi.fn(), setUser: vi.fn(), openExternal: vi.fn(), openMail: vi.fn().mockResolvedValue(undefined), revokeLogout: vi.fn(),
    setState: vi.fn(), focus: vi.fn(), apiMe: vi.fn(), alert: vi.fn(), timing: vi.fn((_value: unknown, _config: Props) => ({ start: vi.fn() })),
  };
  const colors = new Proxy({} as Record<string, string>, { get: (_target, key) => `color:${String(key)}` });
  const user = { id: "fixture-id", name: "Fixture User", email: "fixture@example.test" };
  if (name === "SettingsScreen") useAppStore.getState().setAuth("fixture-token", "fixture-tenant", user);
  const store = {
    token: "fixture-token", user, setUser: calls.setUser, clearAuth: calls.clearAuth,
    approvalsOnPhone: true, setApprovalsOnPhone: calls.approvals,
    reduceMotionPref: false, setReduceMotionPref: calls.motion,
    crashReportsBy: null, setCrashReports: calls.crashReports,
  };
  const effects: Array<() => unknown> = [];
  class Value {
    value: number;
    constructor(value: number) { this.value = value; }
    setValue = vi.fn();
    interpolate = (range: unknown) => ({ range });
  }
  const context = {
    exports: {}, Platform: { OS: mode.os }, I18nManager: { isRTL: mode.rtl }, Linking: { openURL: calls.openMail },
    element: (type: string, nodeProps: Props | null, ...children: unknown[]): Element => ({ type, props: nodeProps ?? {}, children }),
    Fragment: "Fragment", useTheme: () => ({ colors, gradients: { brand: ["a", "b", "c"] } }),
    layoutIsRtl: (locale: Locale) => layoutIsRtl(locale, mode.os, mode.rtl),
    directionWaits: (locale: Locale) => directionWaits(locale, mode.os, mode.rtl),
    useT: () => t, useLocale: () => mode.locale, setLocale: calls.setLocale,
    useLocalePersistenceFailed: () => false, LOCALE_OPTIONS,
    useNavigation: () => ({}),
    useDisclosureLink: () => ({ openWithRetry: (_label: string, open: () => Promise<boolean>) => open() }),
    useRouter: () => ({ back: calls.back, push: calls.push, replace: calls.replace }),
    usePathname: () => options.pathname ?? "/settings",
    useAppStore: (select: (value: typeof store) => unknown) => select(store),
    getAuthSessionSnapshot, isAuthSessionCurrent,
    useAppearanceStore: (select: (value: Props) => unknown) => select({ preference: "system", setPreference: calls.setAppearance }),
    useSafeAreaInsets: () => ({ top: 20, bottom: 12, left: 0, right: 0 }),
    useWindowDimensions: () => ({ width: 390, height: 844 }), useReducedMotion: () => false,
    useState: () => [name === "DrawerHost" ? options.open ?? true : options.me ?? null, calls.setState],
    useRef: (value: unknown) => ({ current: value }), useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => unknown) => { effects.push(fn); },
    useFocusEffect: (fn: () => unknown) => { calls.focus(fn); },
    useQueueBadge: () => null, LTR_TEXT: {},
    useDrawerChrome: () => options.chrome ?? null, DRAWER_BUTTON_INSET: 66,
    DrawerChromeContext: { Provider: "DrawerChromeProvider" }, DRAWER_LIST_ITEMS, isItemActive, isRouteActive,
    Animated: { Value, timing: calls.timing }, BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
    Haptics: { selectionAsync: calls.selection, notificationAsync: calls.notification, NotificationFeedbackType: { Warning: "warning" } },
    Alert: { alert: calls.alert }, api: { me: calls.apiMe },
    MEMBER_PROVIDER_KEYS: false,
    scopeStopEnabled: () => false,
    telegramChannelEnabled: () => false,
    phoneProofEnabled: () => false, phoneKeyEnabled: () => false,
    externalAutomationEnabled: () => false,
    isCanonicalPaidPlan: (plan: unknown) => plan === "TEAM",
    revokePushTokenThenLogout: calls.revokeLogout, openExternalUrl: calls.openExternal,
    initials, radii: { sm: 10 }, Constants: { expoConfig: { version: "1.0.4" } },
    ...Object.fromEntries(["View", "Text", "Pressable", "KeyboardAvoidingView", "ScrollView", "Switch", "AnimatedView", "Icon", "IconMenu", "IconClose", "DrawerExtras", "DrawerSettingsButton", "BackButton", "BackHeader", "DrawerHost", "MeshBackground", "GlassCard", "HomeWidgetRow", "LinearGradient", "TrustedDevices", "EmailVerifyBanner", "MoreRow", "Button"].map(value => [value, value])),
  };
  const fn = runInNewContext(`${compiled[name]}\n${name};`, context) as (props: Props) => Element;
  return { tree: fn(props), calls, colors, effects };
}

const settingsKeys = [
  "settings.plan", "settings.planUnavailable", "settings.appearance",
  ...["system", "light", "dark"].map(choice => `settings.appearance.${choice}`),
  "settings.compPairTitle", "settings.compPairSub", "settings.compApprovalsTitle", "settings.compApprovalsSub",
  "settings.compMotionTitle", "settings.compMotionSub", "settings.crashReportsTitle", "settings.crashReportsSub", "settings.compRedactSub", "settings.compManagedNote",
  "settings.offline", "settings.offlineSubtitle",
];
const expectedCodes = ["en", "tr", "es-419", "pt-BR", "de", "fr", "ja", "ar", "it", "ko", "id", "pl", "hi", "zh-Hans"];
const expectedNames = ["English", "Türkçe", "Español (Latinoamérica)", "Português (Brasil)", "Deutsch", "Français", "日本語", "العربية", "Italiano", "한국어", "Bahasa Indonesia", "Polski", "हिन्दी", "简体中文"];
const expectedEnglishNames = ["English", "Turkish", "Latin American Spanish", "Brazilian Portuguese", "German", "French", "Japanese", "Arabic · RTL", "Italian", "Korean", "Indonesian", "Polish", "Hindi", "Simplified Chinese"];

function expectLeading(el: Element, mode: Mode) {
  expect(el.props.style.textAlign).toBe(mode.os === "web" ? undefined : "left");
  expect(el.props.style.writingDirection).toBeUndefined();
}

describe("scoped native RTL chrome", () => {
  it("touches exactly 23 Text slots with web-preserving native leading alignment", () => {
    const counts: Partial<Record<Screen, number>> = {};
    for (const [name, source] of Object.entries(sources)) {
      let count = 0;
      function visit(node: ts.Node) {
        if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "Text") {
          const style = node.openingElement.attributes.properties.find(attr => ts.isJsxAttribute(attr) && attr.name.getText(source) === "style");
          if (style?.getText(source).includes('textAlign: Platform.OS === "web" ? undefined : "left"')) count++;
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
      counts[name as Screen] = count;
    }
    expect(counts).toEqual({ DrawerHost: 2, BackHeader: 1, MoreRow: 2, BackButton: 0, SettingsScreen: 16, LanguageScreen: 2 });
  });

  it.each(modes)("$locale / $os / effective RTL=$rtl emits the correct scoped Text and glyph props", mode => {
    const drawer = render("DrawerHost", mode, { children: "screen", side: "right" }).tree;
    for (const key of [...DRAWER_LIST_ITEMS.map(item => item.labelKey), "drawer.workspace"]) {
      const matches = nodes(drawer).filter(el => el.type === "Text" && label(el) === t(key));
      expect(matches.length).toBeGreaterThanOrEqual(1);
      matches.forEach(el => expectLeading(el, mode));
    }
    for (const value of ["Braavolabs", "fixture@example.test", "FU"]) expect(textNode(drawer, value).props.style.textAlign).toBeUndefined();

    const header = render("BackHeader", mode, { title: t("nav.settings") }).tree;
    const title = textNode(header, t("nav.settings"));
    expectLeading(title, mode);
    expect(title.props.numberOfLines).toBeUndefined();

    const more = render("MoreRow", mode, { icon: "shield", title: t("settings.aiData"), subtitle: t("settings.aiDataSubtitle") }).tree;
    expectLeading(textNode(more, t("settings.aiData")), mode);
    expectLeading(textNode(more, t("settings.aiDataSubtitle")), mode);
    expect(nodes(more).filter(el => el.type === "Icon").map(el => el.props.name)).toEqual(["shield", "chevron_right"]);
    const back = render("BackButton", mode).tree;
    expect(nodes(back).find(el => el.type === "Icon")?.props.name).toBe("chevron_left");

    const settings = render("SettingsScreen", mode).tree;
    for (const key of settingsKeys) expectLeading(textNode(settings, t(key)), mode);
    for (const value of ["Fixture User", "fixture@example.test", "FU"]) expect(textNode(settings, value).props.style.textAlign).toBeUndefined();
    expect(textNode(settings, t("settings.versionStamp", { version: "1.0.4" })).props.style.textAlign).toBe("center");
    const offline = nodes(settings).find(el => el.type === "Pressable" && el.props.accessibilityLabel === `${t("settings.offline")}, ${t("settings.offlineSubtitle")}`)!;
    expect(nodes(offline).filter(el => el.type === "Icon").map(el => el.props.name)).toEqual(["shield", "chevron_right"]);

    const language = render("LanguageScreen", mode).tree;
    expectLeading(textNode(language, t("settings.language")), mode);
    expectLeading(textNode(language, t((mode.locale === "ar") !== mode.rtl ? "language.rtlNote" : "language.note")), mode);
    const radios = nodes(language).filter(el => el.props.accessibilityRole === "radio");
    expect(radios.map(el => el.props.accessibilityLabel)).toEqual(expectedNames);
    radios.forEach((radio, index) => {
      const texts = nodes(radio).filter(el => el.type === "Text");
      expect(texts.map(label)).toEqual([expectedNames[index], expectedEnglishNames[index]]);
      expect(texts.map(el => el.props.style.textAlign)).toEqual([undefined, undefined]);
      expect(radio.props.accessibilityState.checked).toBe(expectedCodes[index] === mode.locale);
    });
  });

  it.each([false, true])("keeps BackHeader custom nodes and chrome geometry with effective RTL=%s", rtl => {
    const mode: Mode = { locale: "ar", os: "ios", rtl };
    const custom = { type: "CustomTitle", props: {}, children: ["unchanged"] };
    for (const side of ["left", "right", undefined]) {
      const { tree } = render("BackHeader", mode, { title: custom, trailing: "trailing" }, { chrome: side ? { side } : null });
      expect(nodes(tree)).toContain(custom);
      expect(nodes(tree).filter(el => el.type === "Text")).toHaveLength(0);
      expect(tree.children.at(-1)).toBe("trailing");
      expect(tree.props.style).toEqual({ paddingTop: 28, paddingHorizontal: 12, paddingBottom: 8, flexDirection: "row", alignItems: "center", gap: 8,
        ...(side === "right" ? { paddingEnd: 66 } : side === "left" ? { paddingStart: 66 } : {}) });
    }
  });

  it.each([false, true])("retains BackButton and MoreRow callbacks, hit areas and pressed styles for RTL=%s", rtl => {
    const mode: Mode = { locale: "ar", os: "ios", rtl };
    const custom = vi.fn();
    const back = render("BackButton", mode, { onPress: custom });
    back.tree.props.onPress();
    expect(custom).toHaveBeenCalledTimes(1);
    expect(back.calls.back).not.toHaveBeenCalled();
    expect(back.tree.props).toMatchObject({ cssInterop: false, hitSlop: 8, accessibilityRole: "button", accessibilityLabel: t("common.back") });
    expect(back.tree.props.style({ pressed: true })).toEqual({ opacity: 0.6 });
    expect(nodes(back.tree).find(el => el.type === "View")?.props.style).toMatchObject({ width: 44, height: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" });
    const defaultBack = render("BackButton", mode);
    defaultBack.tree.props.onPress();
    expect(defaultBack.calls.back).toHaveBeenCalledTimes(1);

    const pressed = vi.fn();
    const more = render("MoreRow", mode, { icon: "language", title: "Title", subtitle: "Subtitle", onPress: pressed, isLast: true });
    more.tree.props.onPress();
    expect(more.calls.selection).toHaveBeenCalledTimes(1);
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(more.tree.props).toMatchObject({ cssInterop: false, accessibilityRole: "button", accessibilityLabel: "Title, Subtitle" });
    expect(more.tree.props.style({ pressed: true })).toEqual({ opacity: 0.7, minHeight: 44 });
  });

  it.each(SUPPORTED_LOCALES)("%s keeps settings and locale selection controls wired to their existing callbacks", locale => {
    const mode: Mode = { locale, os: "ios", rtl: locale === "ar" };
    const settings = render("SettingsScreen", mode);
    const all = nodes(settings.tree);
    const switches = all.filter(el => el.type === "Switch");
    expect(switches.map(el => el.props.accessibilityLabel)).toEqual([t("settings.compApprovalsTitle"), t("settings.compMotionTitle"), t("settings.crashReportsTitle")]);
    expect(switches.map(el => el.props.value)).toEqual([true, false, false]);
    switches[0].props.onValueChange(false); switches[1].props.onValueChange(true); switches[2].props.onValueChange(true);
    expect(settings.calls.approvals).toHaveBeenCalledExactlyOnceWith(false);
    expect(settings.calls.motion).toHaveBeenCalledExactlyOnceWith(true);
    expect(settings.calls.crashReports).toHaveBeenCalledExactlyOnceWith(true);
    const appearance = all.filter(el => el.props.accessibilityRole === "radio");
    appearance.forEach(el => el.props.onPress());
    expect(settings.calls.setAppearance.mock.calls).toEqual([["system"], ["light"], ["dark"]]);
    const more = all.filter(el => el.type === "MoreRow");
    expect(more).toHaveLength(10);
    more.forEach(el => el.props.onPress());
    const offline = all.find(el => el.props.accessibilityLabel === `${t("settings.offline")}, ${t("settings.offlineSubtitle")}`)!;
    offline.props.onPress();
    expect(settings.calls.push.mock.calls.map(args => args[0])).toEqual(["/settings/notifications", "/settings/plans", "/settings/ai-data", "/settings/language", "/settings/font-licenses", "/settings/export-data", "/settings/delete-account", "/settings/offline"]);
    expect(settings.calls.openExternal.mock.calls).toEqual([["https://app.braavolabs.com/dashboard"]]);
    expect(settings.calls.openMail.mock.calls).toEqual([["mailto:support@yulalab.com"],
      ["mailto:support@yulalab.com?subject=" + encodeURIComponent(`Braavolabs 1.0.4 ios: ${t("settings.feedback")}`)]]);
    const logout = all.find(el => el.type === "Button" && label(el) === t("auth.signOut"))!;
    expect(logout.props).toMatchObject({ variant: "ghost", fullWidth: true, icon: "logout", style: { marginBottom: 16 } });
    logout.props.onPress();
    expect(settings.calls.clearAuth).not.toHaveBeenCalled();
    expect(settings.calls.alert.mock.calls[0].slice(0, 2)).toEqual([t("logout.title"), t("logout.body")]);
    settings.calls.alert.mock.calls[0][2].find((choice: Props) => choice.style === "destructive").onPress();
    expect(settings.calls.revokeLogout).toHaveBeenCalledExactlyOnceWith("fixture-token");
    expect(settings.calls.clearAuth).toHaveBeenCalledTimes(1);
    expect(settings.calls.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
    expect(settings.calls.apiMe).not.toHaveBeenCalled();

    const language = render("LanguageScreen", mode);
    const radios = nodes(language.tree).filter(el => el.props.accessibilityRole === "radio");
    radios.forEach(el => el.props.onPress());
    expect(language.calls.setLocale.mock.calls).toEqual(expectedCodes.map(code => [code]));
    expect(language.calls.selection).toHaveBeenCalledTimes(14);
    expect(nodes(language.tree).filter(el => el.type === "Icon" && el.props.name === "check_circle")).toHaveLength(1);
    expect(nodes(language.tree).filter(el => el.type === "Icon" && el.props.name === "format_textdirection_r_to_l")).toHaveLength(locale === "ar" ? 0 : 1);
    radios.forEach(el => expect(el.props.style({ pressed: true })).toMatchObject({ minHeight: 52, paddingHorizontal: 14, paddingVertical: 14, flexDirection: "row", gap: 12, opacity: 0.7 }));
  });

  it("keeps a canonical paid plan label, profile values and non-mutating render", () => {
    const mode: Mode = { locale: "tr", os: "ios", rtl: false };
    const { tree, calls } = render("SettingsScreen", mode, {}, { me: { name: "Actual Name", email: "actual@example.test", tenant: { plan: "TEAM" }, emailVerifiedAt: "fixture" } });
    expectLeading(textNode(tree, "TEAM"), mode);
    expect(textNode(tree, "Actual Name").props.style.textAlign).toBeUndefined();
    expect(textNode(tree, "actual@example.test").props.style.textAlign).toBeUndefined();
    expect(calls.apiMe).not.toHaveBeenCalled();
    expect(calls.clearAuth).not.toHaveBeenCalled();
  });

  // BRA-264: only a loaded FREE profile is "no active plan". Anything else that
  // is not INDIVIDUAL/TEAM (manual review, legacy paid tiers, unknown values,
  // a missing tenant) may still be a paying customer: it stays "unavailable".
  const settingsPlanText = (me: Props | undefined) => {
    const mode: Mode = { locale: "en", os: "ios", rtl: false };
    const { tree } = me ? render("SettingsScreen", mode, {}, { me }) : render("SettingsScreen", mode);
    return {
      none: nodes(tree).some(el => el.type === "Text" && label(el) === t("settings.planNone")),
      unavailable: nodes(tree).some(el => el.type === "Text" && label(el) === t("settings.planUnavailable")),
    };
  };
  const profile = (tenant: Props | undefined) => ({ name: "Actual Name", email: "actual@example.test", tenant, emailVerifiedAt: "fixture" });

  it("says there is no active plan only for a loaded FREE profile", () => {
    expect(settingsPlanText(profile({ plan: "FREE" }))).toEqual({ none: true, unavailable: false });
  });

  it.each(["MANUAL_REVIEW", "PRO", "CREATOR", "BUSINESS", "ENTERPRISE", "TRIAL", "free", ""])("keeps 'unavailable' for a loaded profile on plan %j (it may be a paying customer)", plan => {
    expect(settingsPlanText(profile({ plan }))).toEqual({ none: false, unavailable: true });
  });

  it("keeps 'unavailable' for a loaded profile without a tenant or plan, and for a missing profile", () => {
    expect(settingsPlanText(profile(undefined))).toEqual({ none: false, unavailable: true });
    expect(settingsPlanText(profile({}))).toEqual({ none: false, unavailable: true });
    expect(settingsPlanText(undefined)).toEqual({ none: false, unavailable: true });
  });

  // A profile loaded before the user subscribed on the Plans screen (pushed on
  // top of Settings) must not stay on screen: refocus reloads it.
  it("reloads the profile when Settings regains focus, but not on the first focus (mount already loads)", async () => {
    const mode: Mode = { locale: "en", os: "ios", rtl: false };
    const { calls } = render("SettingsScreen", mode, {}, { me: profile({ plan: "FREE" }) });
    expect(calls.focus).toHaveBeenCalledTimes(1);
    const onFocus = calls.focus.mock.calls[0][0] as () => unknown;
    calls.apiMe.mockResolvedValue({ id: "fixture-id", email: "actual@example.test", name: "Actual Name", tenant: { plan: "INDIVIDUAL" } });
    await onFocus();
    expect(calls.apiMe).not.toHaveBeenCalled();
    await onFocus();
    expect(calls.apiMe).toHaveBeenCalledExactlyOnceWith("fixture-token");
    await vi.waitFor(() => expect(calls.setState).toHaveBeenCalledWith(expect.objectContaining({ tenant: { plan: "INDIVIDUAL" } })));
  });

  it.each([false, true])("retains drawer active/push/replace/close and slide policy for RTL=%s", rtl => {
    const mode: Mode = { locale: "ar", os: "ios", rtl };
    const { tree, calls, effects } = render("DrawerHost", mode, { side: "right", children: "screen" });
    const items = nodes(tree).filter(el => el.type === "Pressable" && el.props.accessibilityState);
    expect(items).toHaveLength(DRAWER_LIST_ITEMS.length);
    items.forEach((el, index) => {
      expect(el.props.accessibilityLabel).toBe(t(DRAWER_LIST_ITEMS[index].labelKey));
      el.props.onPress();
    });
    expect(calls.push.mock.calls).toEqual([]); // Chat/Code/Settings moved to the tab strip and footer gear (BRA-UI-05)
    expect(calls.replace.mock.calls).toEqual(DRAWER_LIST_ITEMS.filter(item => item.route.startsWith("/(tabs)")).map(item => [item.route]));
    expect(calls.setState.mock.calls).toEqual(DRAWER_LIST_ITEMS.map(() => [false]));
    const panel = nodes(tree).find(el => el.type === "AnimatedView" && el.props.style.transform)!;
    expect(panel.props.style).toMatchObject({ start: 0, width: 335.4, overflow: "hidden", paddingHorizontal: 14, paddingTop: 24, paddingBottom: 14 });
    expect(panel.props.style.transform[0].translateX.range).toEqual({ inputRange: [0, 1], outputRange: [rtl ? 335.4 : -335.4, 0] });
    effects[0]();
    expect(calls.timing.mock.calls[0][1]).toEqual({ toValue: 1, duration: 220, useNativeDriver: true });
    const close = nodes(tree).filter(el => el.type === "Pressable" && el.props.accessibilityLabel === t("drawer.closeA11y"));
    expect(close).toHaveLength(2);
    close.forEach(el => el.props.onPress());
    expect(calls.setState).toHaveBeenCalledTimes(DRAWER_LIST_ITEMS.length + 2);
  });
});

describe("installed native alignment conversion guard", () => {
  it("uses RN 0.88.2 iOS conversion and the separate Android TextInput Kotlin helper", () => {
    const root = "../node_modules/react-native/";
    expect(JSON.parse(readFileSync(new URL(`${root}package.json`, import.meta.url), "utf8")).version).toBe("0.88.2");
    const ios = readFileSync(new URL(`${root}ReactCommon/react/renderer/textlayoutmanager/platform/ios/react/renderer/textlayoutmanager/RCTAttributedTextUtils.mm`, import.meta.url), "utf8");
    const body = ios.match(/RCTResolveTextAlignment\(TextAlignment textAlignment, bool isRTL\)\s*\{([\s\S]*?)\n\}/)?.[1];
    expect(body).toBeDefined();
    expect(ios).toContain("const bool isRTL = textAttributes.layoutDirection == LayoutDirection::RightToLeft;");
    const convertIOS = runInNewContext(`(textAlignment, isRTL) => { ${body!.replaceAll("TextAlignment::", "TextAlignment.")} }`, {
      TextAlignment: { Natural: "natural", Start: "start", End: "end", Left: "left", Right: "right" },
    }) as (value: string, rtl: boolean) => string;
    const android = readFileSync(new URL(`${root}ReactAndroid/src/main/java/com/facebook/react/views/text/TextAttributeProps.kt`, import.meta.url), "utf8");
    // This helper is used by TextInput; it is not the Fabric Text alignment path.
    const input = readFileSync(new URL(`${root}ReactAndroid/src/main/java/com/facebook/react/views/textinput/ReactTextInputManager.kt`, import.meta.url), "utf8");
    expect(input).toContain("TextAttributeProps.getTextAlignment(");
    const arm = (name: string) => android.match(new RegExp(`"${name}" -> if \\(isRTL\\) (Gravity\\.\\w+) else (Gravity\\.\\w+)`));
    const left = arm("left"), right = arm("right");
    expect(left).not.toBeNull(); expect(right).not.toBeNull();
    const gravity = (m: RegExpMatchArray, rtl: boolean) => (rtl ? m[1] : m[2]).replace("Gravity.", "").toLowerCase();
    for (const rtl of [false, true]) {
      expect(convertIOS("left", rtl)).toBe(rtl ? "right" : "left");
      expect(convertIOS("right", rtl)).toBe(rtl ? "left" : "right");
      expect(gravity(left!, rtl)).toBe(rtl ? "right" : "left");
      expect(gravity(right!, rtl)).toBe(rtl ? "left" : "right");
    }
    const paragraph = readFileSync(new URL(`${root}ReactCommon/react/renderer/components/text/ParagraphShadowNode.cpp`, import.meta.url), "utf8");
    expect(paragraph).toMatch(/textAttributes\.layoutDirection\s*=\s*YGNodeLayoutGetDirection\(&yogaNode_\) == YGDirectionRTL\s*\? LayoutDirection::RightToLeft\s*: LayoutDirection::LeftToRight/);
  });
});

const rnAndroidRoot = "../node_modules/react-native/ReactAndroid/src/main/java/com/facebook/react/views/text/";
const androidFabricSources = {
  manager: "ReactTextViewManager.kt",
  layout: "TextLayoutManager.kt",
  view: "ReactTextView.java",
  update: "ReactTextUpdate.kt",
  attributes: "TextAttributeProps.kt",
};
type AndroidFabricSources = Record<keyof typeof androidFabricSources, string>;
const installedAndroid = Object.fromEntries(Object.entries(androidFabricSources).map(([key, name]) =>
  [key, readFileSync(new URL(`${rnAndroidRoot}${name}`, import.meta.url), "utf8")])) as AndroidFabricSources;

function kotlinBody(source: string, name: string) {
  const match = new RegExp(`\\bfun ${name}\\([\\s\\S]*?\\)\\s*:\\s*[\\w.?]+\\s*\\{`).exec(source);
  if (!match) throw new Error(`Installed Kotlin function missing: ${name}`);
  const start = match.index + match[0].length;
  let depth = 1;
  for (let i = start; i < source.length; i++) {
    if (source[i] === "{") depth++;
    if (source[i] === "}" && --depth === 0) return source.slice(start, i);
  }
  throw new Error(`Unclosed installed Kotlin function: ${name}`);
}

const withoutComments = (source: string) => source.replace(/\/\/[^\n]*/g, "");
const flat = (source: string) => withoutComments(source).replace(/\s+/g, " ").trim();

// Narrow syntax normalization of the installed four functions, not a rewritten
// alignment algorithm or a Kotlin/native render test. Expressions and branches
// come from RN bytes; Android's FIRSTSTRONG_LTR result is an explicit fixture.
function normalizeAlignmentKotlin(body: string) {
  return withoutComments(body)
    .replace(/\b(?:val|var)\s+/g, "let ")
    .replaceAll(".toInt()", "")
    .replace(/if \(([^()\n]+)\)\s*((?:Layout.Alignment|Gravity)\.\w+)\s*else\s*((?:Layout.Alignment|Gravity)\.\w+)/g, "($1 ? $2 : $3)")
    .replace(/return when \(alignment\) \{([\s\S]*?)\}/, (_whole, arms: string) => {
      const cases = arms.trim().split("\n").map(arm => {
        const match = arm.trim().match(/^(Layout.Alignment.\w+) -> (.+)$/);
        if (!match) throw new Error(`Unsupported installed Kotlin when arm: ${arm}`);
        return `case ${match[1]}: return ${match[2]};`;
      });
      return `switch (alignment) { ${cases.join(" ")} default: throw new Error("Unknown alignment"); }`;
    });
}

class MapBufferFixture {
  constructor(private entries: Record<number, unknown>) {}
  get count() { return Object.keys(this.entries).length; }
  contains(key: number) { return Object.hasOwn(this.entries, key); }
  getMapBuffer(key: number) {
    const value = this.entries[key];
    if (!(value instanceof MapBufferFixture)) throw new Error(`Missing fixture buffer: ${key}`);
    return value;
  }
  getString(key: number) {
    const value = this.entries[key];
    if (typeof value !== "string") throw new Error(`Missing fixture string: ${key}`);
    return value;
  }
}

function androidFabricConverter(source: AndroidFabricSources, scriptRTL: boolean) {
  const signatures = {
    isRTL: "attributedString",
    getTextAlignmentAttr: "attributedString",
    getTextAlignment: "attributedString, spanned, alignmentAttr",
    getTextGravity: "attributedString, spanned",
  };
  const code = Object.entries(signatures).map(([name, args]) =>
    `function ${name}(${args}) { ${normalizeAlignmentKotlin(kotlinBody(source.layout, name))} }`).join("\n");
  const direction = source.attributes.match(/fun getLayoutDirection\(layoutDirection: String\?\): Int \{\s*return when \(layoutDirection\) \{([\s\S]*?)\n      \}\n    \}/)?.[1];
  if (!direction) throw new Error("Installed Kotlin layout-direction converter missing");
  const directionCode = "switch (layoutDirection) { " + direction
    .replace(/else -> \{[\s\S]*?ReactConstants\.UNSET\s*\}/, "default: return ReactConstants.UNSET;")
    .replace(/null,\s*"undefined" -> ReactConstants\.UNSET/, 'case null: case undefined: case "undefined": return ReactConstants.UNSET;')
    .replace(/"(\w+)" -> (LayoutDirection\.\w+)/g, 'case "$1": return $2;') + " }";
  const heuristic = vi.fn(() => scriptRTL);
  return {
    heuristic,
    convert: runInNewContext(`
      TextAttributeProps.getLayoutDirection = function(layoutDirection) { ${directionCode} };
      ${code}
      getTextGravity;
    `, {
      AS_KEY_FRAGMENTS: 2, FR_KEY_TEXT_ATTRIBUTES: 5,
      TextAttributeProps: { TA_KEY_ALIGNMENT: 12, TA_KEY_LAYOUT_DIRECTION: 23 },
      LayoutDirection: { RTL: "rtl", LTR: "ltr" }, ReactConstants: { UNSET: -1, TAG: "fixture" }, FLog: { w: vi.fn() },
      Layout: { Alignment: { ALIGN_NORMAL: "normal", ALIGN_OPPOSITE: "opposite", ALIGN_CENTER: "center" } },
      Gravity: { LEFT: "left", RIGHT: "right", CENTER_HORIZONTAL: "center" },
      TextDirectionHeuristics: { FIRSTSTRONG_LTR: { isRtl: heuristic } },
    }) as (attributes: MapBufferFixture, text: string) => string,
  };
}

function paragraphBuffer(rtl: boolean, alignment: string | null) {
  return new MapBufferFixture({ 2: new MapBufferFixture({ 0: new MapBufferFixture({
    5: new MapBufferFixture({ 23: rtl ? "rtl" : "ltr", ...(alignment === null ? {} : { 12: alignment }) }),
  }) }) });
}

const alignmentMatrix = [false, true].flatMap(paragraphRTL => [false, true].flatMap(scriptRTL =>
  (["left", "right", "center", null] as const).map(alignment => ({ paragraphRTL, scriptRTL, alignment,
    physical: alignment === "center" ? "center" : (paragraphRTL !== (alignment === "right") ? "right" : "left"),
  }))));

function assertFabricAndroidContract(source: AndroidFabricSources) {
  const manager = flat(source.manager), layout = flat(source.layout), view = flat(source.view), update = flat(source.update);
  expect(manager).toContain("val stateMapBuffer = stateWrapper.stateDataMapBuffer return if (stateMapBuffer != null) { getReactTextUpdate(view, props, stateMapBuffer)");
  expect(manager).toContain("val attributedString: MapBuffer = state.getMapBuffer(TX_STATE_KEY_ATTRIBUTED_STRING.toInt())");
  expect(manager).toContain("return ReactTextUpdate( spanned, -1, TextLayoutManager.getTextGravity(attributedString, spanned), textBreakStrategy,");
  expect(manager).toContain("val update = extraData as ReactTextUpdate");
  expect(manager).toContain("view.setText(update)");
  expect(update).toContain("public val textAlign: Int");
  expect(update).toContain("text, jsEventCounter, textAlign, textBreakStrategy, justificationMode,");
  expect(view).toContain("int nextTextAlign = update.getTextAlign(); if (nextTextAlign != getGravityHorizontal()) { setGravityHorizontal(nextTextAlign);");
  expect(view).toContain("setGravity( (getGravity() & ~Gravity.HORIZONTAL_GRAVITY_MASK & ~Gravity.RELATIVE_HORIZONTAL_GRAVITY_MASK) | gravityHorizontal);");
  expect(layout).toContain("val alignment = getTextAlignment(attributedString, text, alignmentAttr)");
  expect(layout).toContain("createLayout( text, boring, width, widthYogaMeasureMode, includeFontPadding, textBreakStrategy, hyphenationFrequency, alignment,");
  expect(layout).toContain(".setAlignment(alignment)");
  expect(layout).toContain("TextDirectionHeuristics.FIRSTSTRONG_LTR.isRtl(spanned, 0, spanned.length)");
  // Numeric fixture keys are tied to the actual MapBuffer schema, not guessed.
  expect(layout).toContain("const val AS_KEY_FRAGMENTS: Int = 2");
  expect(layout).toContain("const val FR_KEY_TEXT_ATTRIBUTES: Int = 5");
  expect(source.attributes).toContain("TA_KEY_ALIGNMENT: Int = 12");
  expect(source.attributes).toContain("TA_KEY_LAYOUT_DIRECTION: Int = 23");
  for (const row of alignmentMatrix) {
    const { convert } = androidFabricConverter(source, row.scriptRTL);
    expect(convert(paragraphBuffer(row.paragraphRTL, row.alignment), row.scriptRTL ? "العربية" : "Latin")).toBe(row.physical);
  }
}

const fabricMutations: Array<[string, keyof AndroidFabricSources, string, string]> = [
  ["Fabric state path", "manager", "stateWrapper.stateDataMapBuffer", "stateWrapper.stateData"],
  ["manager gravity handoff", "manager", "TextLayoutManager.getTextGravity(attributedString, spanned)", "Gravity.LEFT"],
  ["alignment attribute", "layout", "return textAttributes.getString(TextAttributeProps.TA_KEY_ALIGNMENT.toInt())", "return null"],
  ["paragraph direction", "layout", ") == LayoutDirection.RTL", ") == LayoutDirection.LTR"],
  ["script direction heuristic", "layout", "TextDirectionHeuristics.FIRSTSTRONG_LTR", "TextDirectionHeuristics.FIRSTSTRONG_RTL"],
  ["right alignment branch", "layout", 'alignmentAttr == "right"', 'alignmentAttr == "left"'],
  ["physical gravity", "layout", "ALIGN_NORMAL -> if (swapLeftAndRight) Gravity.RIGHT else Gravity.LEFT", "ALIGN_NORMAL -> if (swapLeftAndRight) Gravity.LEFT else Gravity.RIGHT"],
  ["measurement alignment", "layout", "getTextAlignment(attributedString, text, alignmentAttr)", "getTextAlignment(attributedString, text, null)"],
  ["update alignment property", "update", "public val textAlign: Int", "public val ignoredAlign: Int"],
  ["native view gravity application", "view", "setGravityHorizontal(nextTextAlign);", "setGravityHorizontal(0);"],
];

describe("Android Fabric Text path mutation rejection", () => {
  it("accepts the actual installed Fabric state, Kotlin alignment, update and native gravity chain", () => {
    assertFabricAndroidContract(installedAndroid);
  });
  it.each(alignmentMatrix)("extracts Kotlin semantics: paragraphRTL=$paragraphRTL scriptRTL=$scriptRTL alignment=$alignment", row => {
    const { convert, heuristic } = androidFabricConverter(installedAndroid, row.scriptRTL);
    const text = row.scriptRTL ? "العربية" : "Latin";
    expect(convert(paragraphBuffer(row.paragraphRTL, row.alignment), text)).toBe(row.physical);
    expect(heuristic).toHaveBeenCalledTimes(2);
    expect(heuristic).toHaveBeenNthCalledWith(1, text, 0, text.length);
    expect(heuristic).toHaveBeenNthCalledWith(2, text, 0, text.length);
  });
  it.each([false, true])("uses the installed missing/empty-fragment and no-direction fallbacks with scriptRTL=%s", scriptRTL => {
    const { convert } = androidFabricConverter(installedAndroid, scriptRTL);
    const text = scriptRTL ? "العربية" : "Latin";
    const buffers = [new MapBufferFixture({}), new MapBufferFixture({ 2: new MapBufferFixture({}) }),
      new MapBufferFixture({ 2: new MapBufferFixture({ 0: new MapBufferFixture({ 5: new MapBufferFixture({ 12: "left" }) }) }) })];
    buffers.forEach(buffer => expect(convert(buffer, text)).toBe("left"));
  });
  it.each(fabricMutations)("rejects changed %s in installed source", (_name, key, before, after) => {
    expect(installedAndroid[key]).toContain(before);
    const changed = { ...installedAndroid, [key]: installedAndroid[key].replaceAll(before, after) };
    expect(() => assertFabricAndroidContract(changed)).toThrow();
  });
});
