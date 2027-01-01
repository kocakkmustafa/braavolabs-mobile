import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { currency, initials } from "./format";

vi.mock("react-native", () => ({ I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { directionWaits } from "./layoutDirection";
import { LOCALE_OPTIONS } from "./localeRegistry";
import { wordSize } from "./buttonRow";
import { figureSize } from "./tileRow";

type Props = Record<string, any>;
type Node = { type: string; props: Props; children: unknown[]; key?: string };
type Locale = (typeof SUPPORTED_LOCALES)[number];
const paths = { header: "../components/Header.tsx", dashboard: "../app/(tabs)/index.tsx", notifications: "../app/settings/notifications.tsx", section: "../components/SectionHead.tsx", language: "../app/settings/language.tsx" };
const source = Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, readFileSync(new URL(path, import.meta.url), "utf8")])) as Record<keyof typeof paths, string>;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function compile(text: string, names: string[]) {
  const file = ts.createSourceFile("fixture.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const statements = file.statements.filter(node =>
    (ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? "")) ||
    (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => ["CHANNELS", "WEB_DASHBOARD_URL", "OPTIONS"].includes(d.name.getText(file)))));
  expect(statements.filter(ts.isFunctionDeclaration)).toHaveLength(names.length);
  return ts.transpileModule(statements.map(node => node.getText(file)).join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment" },
  }).outputText;
}
const headerCode = compile(source.header, ["Header"]);
const dashboardCode = compile(source.dashboard, ["KpiTile", "DashboardScreen"]);
const notificationCode = compile(source.notifications, ["NotificationsSettings"]);
const sectLabelCode = compile(source.dashboard, ["SectLabel"]);
const sectionCode = compile(source.section, ["SectionHead"]);
const languageCode = compile(source.language, ["LanguageScreen"]);
function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== "object" || !("type" in tree)) return [];
  const node = tree as Node;
  return [node, ...node.children.flatMap(nodes)];
}
const label = (node: Node) => node.children.filter(c => typeof c === "string" || typeof c === "number").join("");
const ofType = (tree: unknown, type: string) => nodes(tree).filter(node => node.type === type);
function textNode(tree: unknown, text: string) {
  const matches = ofType(tree, "Text").filter(node => label(node) === text);
  expect(matches).toHaveLength(1);
  return matches[0];
}
const colors = new Proxy({} as Record<string, string>, { get: (_target, key) => `color:${String(key)}` });
const trailing = { type: "Trailing", props: { marker: "preserve" }, children: [] };
function element(type: string | ((props: Props) => Node), props: Props | null, ...children: unknown[]): Node {
  // React keeps reconciliation keys outside component props.
  const { key, ...elementProps } = props ?? {};
  const identity = key == null ? {} : { key: String(key) };
  if (typeof type === "function") return { type: type.name, props: elementProps, children: [type({ ...elementProps, children })], ...identity };
  return { type, props: elementProps, children, ...identity };
}
function context(fontScale = 1, state: unknown[] = [], platform = "ios") {
  let cursor = 0;
  const calls = { push: vi.fn(), replace: vi.fn(), effect: vi.fn(), poll: vi.fn(), openSettings: vi.fn(), permissions: vi.fn(), setState: vi.fn(), updatePrefs: vi.fn(async () => undefined), getPrefs: vi.fn(async () => ({})), api: vi.fn() };
  const api = new Proxy({ getNotificationPrefs: calls.getPrefs, updateNotificationPrefs: calls.updatePrefs }, { get: (target, key) => Reflect.get(target, key) ?? calls.api });
  return { calls, value: {
    exports: {}, NOTIFICATION_TOOLS: false, element, Fragment: "Fragment", useTheme: () => ({ colors }), useT: () => t,
    Platform: { OS: platform }, I18nManager: { isRTL: false }, useLocale: () => "tr", setLocale: vi.fn(), LOCALE_OPTIONS, directionWaits, useLocalePersistenceFailed: () => false,
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale, scale: 3 }),
    useSafeAreaInsets: () => ({ top: 20, bottom: 12, left: 0, right: 0 }),
    useNavigation: () => ({}),
    useDisclosureLink: () => ({ openWithRetry: (_label: string, open: () => Promise<boolean>) => open() }),
    useRouter: () => ({ push: calls.push, replace: calls.replace }),
    useState: () => [state[cursor++], calls.setState], useCallback: (fn: unknown) => fn, useEffect: calls.effect,
    useRef: (value: unknown) => ({ current: value }), useFocusEffect: calls.effect,
    AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
    useFocusPoll: (...args: unknown[]) => { calls.poll(...args); return { lastUpdated: new Date("2026-09-08T10:00:00Z") }; },
    useAppStore: (select: (store: Props) => unknown) => select({ token: "fixture-token", sessionGeneration: 1, user: { name: "Fixture User" } }),
    // This layout-only compiler strips imports; decision callbacks are exercised
    // by approval-handlers.test.ts against the real production hook.
    useTabApprovalDecision: () => ({ prepareDecision: vi.fn(), reconcile: vi.fn(), pendingOnly: (rows: unknown[]) => rows }),
    getAuthSessionSnapshot: () => ({ generation: 1, token: "fixture-token" }),
    isAuthSessionCurrent: () => true,
    useHeldControls: () => [], useApprovalPhone: () => null, phoneMatches: () => false, APPROVAL_PUSH_DETAIL: false,
    Linking: { openSettings: calls.openSettings }, Notifications: { getPermissionsAsync: calls.permissions }, api,
    initials, currency, wordSize, figureSize, timeAgo: () => "fixture time", isCanonicalPaidPlan: () => false,
    radii: { sm: 8, lg: 16 }, Haptics: { selectionAsync: vi.fn(), impactAsync: vi.fn(), ImpactFeedbackStyle: { Light: "light" } },
    ...Object.fromEntries(["View", "Text", "HelmetLogo", "StatusDot", "KeyboardAvoidingView", "ScrollView", "Pressable", "RefreshControl", "MeshBackground", "BackHeader", "GlassCard", "HomeWidgetRow", "Icon", "Toggle", "Skeleton", "SectLabel", "CompanyRow", "ActivityRow", "EmptyState", "ConnErrorCard", "StaleBanner", "ActiveRunRow", "LockStatusControl", "ApprovalCard", "LinearGradient"].map(name => [name, name])),
  } };
}
function renderHeader(props: Props, code = headerCode, platform = "ios") {
  const ctx = context(1, [], platform);
  return (runInNewContext(`${code}\nHeader;`, ctx.value) as (props: Props) => Node)(props);
}
function renderDashboard(fontScale: number, options: Props = {}, code = dashboardCode) {
  const noData = options.noData ?? false;
  const state = [noData ? null : (options.health ?? { activeRuns: 7, pendingApprovals: 3 }), null, noData ? null : { totalCostUsd: 1200 },
    noData ? [] : [{ id: "company" }], [], null, null, [], false, options.loaded ?? true, options.error ?? false, false,
    null, false, false, new Date("2026-09-08T10:00:00Z")];
  const ctx = context(fontScale, state, options.platform ?? "ios");
  const tree = (runInNewContext(`${headerCode}\n${code}\nDashboardScreen;`, ctx.value) as () => Node)();
  return { tree, ...ctx.calls };
}
function renderNotifications(fontScale: number, options: Props = {}, code = notificationCode) {
  const granted = options.granted === undefined ? false : options.granted;
  const ctx = context(fontScale, [granted, { approvals: true, risks: true, runs: false, drafts: false }, options.loaded ?? true]);
  const tree = (runInNewContext(`${code}\nNotificationsSettings;`, ctx.value) as () => Node)();
  return { tree, ...ctx.calls };
}
function assertDashboardLayout(tree: Node, large: boolean) {
  const headers = ofType(tree, "Header");
  expect(headers).toHaveLength(1);
  const scroll = ofType(tree, "ScrollView")[0];
  expect(ofType(scroll, "Header")).toHaveLength(large ? 1 : 0);
  expect(Boolean(headers[0].props.expanded)).toBe(large);
  if (large) {
    const first = scroll.children.flat(Infinity).find(child => child && typeof child === "object") as Node;
    expect(first.props.style).toEqual({ marginHorizontal: -16 });
    expect(ofType(first, "Header")).toHaveLength(1);
  }
  const tiles = ofType(tree, "KpiTile");
  expect(tiles).toHaveLength(4);
  tiles.forEach(tile => {
    const wrapper = nodes(tree).find(node => node.children.includes(tile))!;
    expect(wrapper.props.style).toEqual({ flexBasis: large ? "100%" : "48%", flexGrow: 1 });
    expect(textNode(tile, tile.props.label).props.numberOfLines).toBe(large ? undefined : 2);
  });
  expect(tiles.map(tile => tile.props.value)).toEqual([7, currency(1200, 0), 3, 1]);
}
function assertGreeting(tree: Node, text: string, large: boolean, platform = "ios") {
  const greeting = textNode(tree, text);
  expect(greeting.key).toBe(large ? "greet-large" : "greet-compact");
  expect(greeting.props.key).toBeUndefined();
  expect(ofType(tree, "ScrollView")[0].children).toContain(greeting);
  expect(nodes(tree).filter(node => node.key === greeting.key)).toEqual([greeting]);
  expect(greeting.props.style).toEqual({ fontFamily: "SpaceGrotesk_700Bold", fontSize: 12,
    color: colors.textSecondary, marginTop: 4, marginBottom: 14, letterSpacing: 0,
    textAlign: platform === "web" ? undefined : "left" });
  expect(greeting.props.numberOfLines).toBeUndefined();
  return greeting;
}
function assertBanner(tree: Node, large: boolean) {
  const description = textNode(tree, t("notifications.osOffBanner"));
  const card = ofType(tree, "GlassCard").find(node => node.children.includes(description))!;
  expect(card.props).toMatchObject({ padding: 12, tint: colors.surface, borderColor: colors.warning + "4D" });
  expect(card.props.style).toEqual({ marginBottom: 16, flexDirection: large ? "column" : "row", alignItems: large ? "stretch" : "center", gap: 10 });
  expect(description.props.style).toEqual({ flex: large ? undefined : 1, fontSize: 12, color: colors.textSecondary, fontFamily: "Inter_400Regular" });
  const action = ofType(card, "Pressable")[0];
  expect(action.props.hitSlop).toBe(8);
  expect(action.props.style).toEqual(large ? { alignSelf: "flex-start" } : undefined);
  expect(textNode(action, t("notifications.openSettings")).props.style).toEqual({ fontSize: 12, fontWeight: "600", color: colors.primary, fontFamily: "Inter_600SemiBold" });
  expect(card.children.map(child => (child as Node).type)).toEqual(["Icon", "Text", "Pressable"]);
  return action;
}

describe("unchanged default Header actual-tree contract", () => {
  const goldens = ["fae0b2bebe05204f4cfb8c01e790149512895d41720834a0a6ffcdb04907d1dc", "fbf769a1e6287cd37667d539c591cc3659eb6f825c0a1f9e499858d1eff73acb", "fae0b2bebe05204f4cfb8c01e790149512895d41720834a0a6ffcdb04907d1dc", "e061436eede23277795d01a2124cbed002656e9f63d217ef63d85cf8dbb12363", "b6a82d1fb487ae0b58665cfd5b3e75f5ce2841e9496e97e89aff06b54f30528c", "62cac181f490688aed6a4be06aa04e4ce0c5efb402935d53faf8d7768363d6df", "b6a82d1fb487ae0b58665cfd5b3e75f5ce2841e9496e97e89aff06b54f30528c", "d9bce2bde249b1206703f2579810ba31884d8cd64ddffe0d51dc1e46a8f8d59c"];
  it.each([false, true].flatMap(showLogo => [false, true].flatMap(live => [false, true].map(subtitle => ({ showLogo, live, subtitle })))))("preserves baseline tree %j", (row) => {
    const index = Number(row.showLogo) * 4 + Number(row.live) * 2 + Number(row.subtitle);
    const props = { title: "fixture title", subtitle: row.subtitle ? "fixture subtitle" : undefined, showLogo: row.showLogo, live: row.live, trailing };
    for (const expanded of [undefined, false]) {
      const tree = renderHeader({ ...props, expanded });
      expect(hash(JSON.stringify(tree))).toBe(goldens[index]);
      expect(ofType(tree, "Trailing")[0]).toBe(trailing);
    }
  });
  it("preserves the exact pre-edit normal Header return bytes", () => {
    const file = ts.createSourceFile("Header.tsx", source.header, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const fn = file.statements.find(ts.isFunctionDeclaration)!;
    const normalReturn = fn.body!.statements.find(ts.isReturnStatement)!;
    expect(hash(normalReturn.getText(file))).toBe("98d0ad052765d6711001229e3e6d7c4a5410efd7847f16d6d7b486f4e72dbc8d");
  });
});

describe("expanded Header and dashboard actual TSX", () => {
  it.each(SUPPORTED_LOCALES)("%s preserves translated case and native-leading label alignment", locale => {
    setLocale(locale, { persist: false });
    for (const platform of ["ios", "android", "web"]) {
      const ctx = () => context(1, [], platform).value;
      const tile = (runInNewContext(`${dashboardCode}\nKpiTile;`, ctx()) as (props: Props) => Node)({ label: t("dashboard.kpiActiveRuns"), value: 7 });
      const sectionLabel = (runInNewContext(`${sectLabelCode}\nSectLabel;`, ctx()) as (props: Props) => Node)({ children: t("home.activity") });
      const sectionHead = (runInNewContext(`${sectionCode}\nSectionHead;`, ctx()) as (props: Props) => Node)({ title: t("companyDetail.liveActivity") });
      const language = (runInNewContext(`${languageCode}\nLanguageScreen;`, ctx()) as () => Node)();
      const labels = [textNode(tile, t("dashboard.kpiActiveRuns")), textNode(sectionLabel, t("home.activity")), textNode(sectionHead, t("companyDetail.liveActivity")), textNode(language, t("settings.language"))];
      labels.forEach(node => expect(node.props.style.textTransform).toBeUndefined());
      labels.slice(0, 2).forEach(node => expect(node.props.style.textAlign).toBe(platform === "web" ? undefined : "left"));
      expect(textNode(tile, "7").props.style.textAlign).toBeUndefined();
      expect(labels.map(label)).toEqual(["dashboard.kpiActiveRuns", "home.activity", "companyDetail.liveActivity", "settings.language"].map(key => t(key)));
      if (locale === "tr") expect(labels.map(label)).toEqual(["Aktif çalıştırmalar", "Etkinlik", "Canlı etkinlik", "Dil"]);
    }
  });
  it.each([1, 1.499, 1.5, 3.571])("scale %s lets original avatar initials grow inside minimum dimensions", fontScale => {
    const { tree } = renderDashboard(fontScale);
    const avatar = ofType(tree, "Header")[0].props.trailing;
    const outer = ofType(avatar, "View")[0];
    const inner = ofType(avatar, "LinearGradient")[0];
    for (const [node, size] of [[outer, 44], [inner, 32]] as const) {
      expect(node.props.style).toMatchObject({ minWidth: size, minHeight: size, padding: 4 });
      expect(node.props.style.width).toBeUndefined();
      expect(node.props.style.height).toBeUndefined();
    }
    expect(textNode(avatar, initials("Fixture User")).props.style).toMatchObject({ fontSize: 12, fontWeight: "700", fontFamily: "SpaceGrotesk_700Bold" });
  });
  it.each(SUPPORTED_LOCALES)("%s gives the actual large KpiTile label unlimited lines", locale => {
    setLocale(locale, { persist: false });
    const tile = (runInNewContext(`${dashboardCode}\nKpiTile;`, context().value) as (props: Props) => Node)({ label: t("dashboard.kpiActiveRuns"), value: 7, loaded: true, largeText: true });
    expect(textNode(tile, t("dashboard.kpiActiveRuns")).props.numberOfLines).toBeUndefined();
    expect(textNode(tile, "7").props.style).toMatchObject({ fontSize: 26, lineHeight: 28 });
  });
  it.each(SUPPORTED_LOCALES)("%s keeps expanded full title and existing chrome", locale => {
    setLocale(locale, { persist: false });
    const tree = renderHeader({ title: t("nav.commandCenter"), subtitle: "fixture subtitle", showLogo: true, live: true, trailing, expanded: true });
    const title = textNode(tree, t("nav.commandCenter"));
    expect(title.props.numberOfLines).toBeUndefined();
    expect(title.props.style).toEqual({ fontFamily: "Inter_700Bold", fontWeight: "700", fontSize: 26, color: colors.textPrimary, letterSpacing: -0.5, textAlign: "left" });
    const titleParent = nodes(tree).find(node => node.children.includes(title))!;
    expect(titleParent.props.style).toMatchObject({ paddingHorizontal: 20 });
    const row = nodes(tree).find(node => node.children.includes(trailing))!;
    expect(row.props.style).toMatchObject({ paddingStart: 68, paddingEnd: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" });
    expect(ofType(tree, "HelmetLogo")[0].props).toEqual({ size: 28, glow: false });
    expect(ofType(tree, "StatusDot")[0].props).toEqual({ status: "running", ping: true, size: 6 });
    expect(ofType(tree, "Trailing")).toEqual([trailing]);
  });
  it.each(SUPPORTED_LOCALES)("%s applies native-leading only to the expanded title and subtitle", locale => {
    setLocale(locale, { persist: false });
    for (const platform of ["ios", "android", "web"]) {
      const title = t("nav.commandCenter");
      const subtitle = t("dashboard.liveUpdated", { time: "fixture time" });
      const tree = renderHeader({ title, subtitle, expanded: true, showLogo: true, live: true, trailing }, headerCode, platform);
      const texts = [textNode(tree, title), textNode(tree, subtitle)];
      texts.forEach(node => {
        expect(node.props.style.textAlign).toBe(platform === "web" ? undefined : "left");
        expect(node.props.style.writingDirection).toBeUndefined();
        expect(node.props.style.textTransform).toBeUndefined();
        expect(node.props.numberOfLines).toBeUndefined();
      });
      expect(texts.map(label)).toEqual([title, subtitle]);
      expect(texts[1].props.style).toMatchObject({ flex: 1, fontSize: 12, color: colors.textMuted, fontFamily: "Inter_400Regular" });
      const normal = renderHeader({ title, subtitle, trailing }, headerCode, platform);
      expect(textNode(normal, title).props.style.textAlign).toBeUndefined();
      expect(textNode(normal, subtitle).props.style.textAlign).toBeUndefined();
      expect(ofType(tree, "Trailing")).toEqual([trailing]);
    }
  });
  it.each(SUPPORTED_LOCALES)("%s rekeys only the greeting Text at the existing threshold", locale => {
    setLocale(locale, { persist: false });
    const text = [t("dashboard.runsStreaming", { n: 7 }), t("dashboard.approvalsWaiting", { n: 3 })].join(" · ");
    const keys = [1, 1.499, 1.5, 3.571, 1.499].map(fontScale => {
      const result = renderDashboard(fontScale);
      const greeting = assertGreeting(result.tree, text, fontScale >= 1.5);
      expect(result.tree.key).toBeUndefined();
      expect(ofType(result.tree, "Header")[0].key).toBeUndefined();
      const scroll = ofType(result.tree, "ScrollView")[0];
      expect(scroll.key).toBeUndefined();
      expect(scroll.props.refreshControl.props).toMatchObject({ refreshing: false, onRefresh: expect.any(Function) });
      assertDashboardLayout(result.tree, fontScale >= 1.5);
      expect(result.poll).toHaveBeenCalledOnce();
      expect(result.poll.mock.calls[0][1]).toEqual({ intervalMs: 15000 });
      expect(result.api).not.toHaveBeenCalled();
      expect(result.effect).not.toHaveBeenCalled();
      expect(result.setState).not.toHaveBeenCalled();
      ofType(result.tree, "Header")[0].props.trailing.props.onPress();
      expect(result.push).toHaveBeenCalledExactlyOnceWith("/settings");
      return greeting.key;
    });
    expect(keys).toEqual(["greet-compact", "greet-compact", "greet-large", "greet-large", "greet-compact"]);
    for (const platform of ["ios", "android", "web"]) {
      for (const fontScale of [1, 3.571]) {
        const result = renderDashboard(fontScale, { platform, health: { activeRuns: 0, pendingApprovals: 0 } });
        assertGreeting(result.tree, t("dashboard.updatedAt", { time: "fixture time" }), fontScale >= 1.5, platform);
        expect(result.api).not.toHaveBeenCalled();
      }
    }
  });
  it.each(SUPPORTED_LOCALES.flatMap(locale => [1, 1.499, 1.5, 3.571].map(fontScale => ({ locale, fontScale }))))("$locale scale=$fontScale places one Header and four truthful tiles", ({ locale, fontScale }) => {
    setLocale(locale, { persist: false });
    const result = renderDashboard(fontScale);
    assertDashboardLayout(result.tree, fontScale >= 1.5);
    expect(result.poll.mock.calls[0][1]).toEqual({ intervalMs: 15000 });
    expect(result.api).not.toHaveBeenCalled();
    const header = ofType(result.tree, "Header")[0];
    header.props.trailing.props.onPress();
    expect(result.push).toHaveBeenCalledExactlyOnceWith("/settings");
    const refresh = ofType(result.tree, "ScrollView")[0].props.refreshControl as Node;
    expect(refresh.type).toBe("RefreshControl");
    expect(refresh.props).toMatchObject({ refreshing: false, tintColor: colors.primary, onRefresh: expect.any(Function) });
  });
  it.each(SUPPORTED_LOCALES)("%s keys only the KPI subtree by the existing large-text threshold", locale => {
    setLocale(locale, { persist: false });
    const keys = [1, 1.499, 1.5, 3.571, 1.499].map(fontScale => {
      const result = renderDashboard(fontScale);
      const { tree } = result;
      const tile = ofType(tree, "KpiTile")[0];
      const wrapper = nodes(tree).find(node => node.children.includes(tile))!;
      const grid = nodes(tree).find(node => node.children.includes(wrapper))!;
      const expectedKey = fontScale >= 1.5 ? "kpi-large" : "kpi-compact";
      expect(grid.key).toBe(expectedKey);
      expect(grid.props.key).toBeUndefined();
      expect(nodes(tree).filter(node => node.key === expectedKey)).toEqual([grid]);
      expect(ofType(grid, "Header")).toHaveLength(0);
      expect(ofType(grid, "ScrollView")).toHaveLength(0);
      expect(tree.key).toBeUndefined();
      expect(ofType(tree, "Header")[0].key).toBeUndefined();
      expect(ofType(tree, "ScrollView")[0].key).toBeUndefined();
      assertDashboardLayout(tree, fontScale >= 1.5);
      expect(ofType(grid, "KpiTile").map(node => node.props.value)).toEqual([7, currency(1200, 0), 3, 1]);
      expect(result.poll).toHaveBeenCalledOnce();
      expect(result.poll.mock.calls[0][1]).toEqual({ intervalMs: 15000 });
      expect(result.api).not.toHaveBeenCalled();
      expect(result.effect).not.toHaveBeenCalled();
      expect(result.setState).not.toHaveBeenCalled();
      return grid.key;
    });
    expect(keys).toEqual(["kpi-compact", "kpi-compact", "kpi-large", "kpi-large", "kpi-compact"]);
  });
  it.each([1, 3.571].flatMap(fontScale => ["loading", "fresh", "stale", "unreachable"].map(mode => ({ fontScale, mode }))))("preserves $mode data visibility at $fontScale", ({ fontScale, mode }) => {
    const { tree, api } = renderDashboard(fontScale, { loaded: mode !== "loading", error: ["stale", "unreachable"].includes(mode), noData: mode === "unreachable" });
    expect(ofType(tree, "KpiTile")).toHaveLength(mode === "unreachable" ? 0 : 4);
    expect(ofType(tree, "ConnErrorCard")).toHaveLength(mode === "unreachable" ? 1 : 0);
    expect(ofType(tree, "StaleBanner")).toHaveLength(mode === "stale" ? 1 : 0);
    if (mode === "loading") expect(ofType(tree, "Skeleton").length).toBeGreaterThanOrEqual(4);
    const greetings = nodes(tree).filter(node => node.key === (fontScale >= 1.5 ? "greet-large" : "greet-compact"));
    expect(greetings).toHaveLength(["loading", "unreachable"].includes(mode) ? 0 : 1);
    expect(api).not.toHaveBeenCalled();
  });
});

describe("Notifications actual TSX permission layout", () => {
  it.each(SUPPORTED_LOCALES.flatMap(locale => [1, 1.499, 1.5, 3.571].map(fontScale => ({ locale, fontScale }))))("$locale scale=$fontScale preserves copy, settings action and preferences", ({ locale, fontScale }) => {
    setLocale(locale, { persist: false });
    const result = renderNotifications(fontScale);
    const action = assertBanner(result.tree, fontScale >= 1.5);
    action.props.onPress();
    expect(result.openSettings).toHaveBeenCalledExactlyOnceWith();
    expect(result.permissions).not.toHaveBeenCalled();
    expect(result.getPrefs).not.toHaveBeenCalled();
    expect(result.updatePrefs).not.toHaveBeenCalled();
    const toggles = ofType(result.tree, "Toggle");
    expect(toggles.map(node => node.props.value)).toEqual([true, true, false, false]);
    expect(toggles.map(node => node.props.disabled)).toEqual([true, true, true, true]);
    expect(toggles.map(node => node.props.accessibilityLabel)).toEqual(["notifications.approvals", "notifications.riskShield", "notifications.pipelineRuns", "notifications.drafts"].map(key => t(key)));
    toggles[2].props.onValueChange(true);
    expect(result.updatePrefs).not.toHaveBeenCalled(); // OS disabled: even a retained callback must be inert.
    expect(textNode(result.tree, t("notifications.footer")).props.style).toMatchObject({ fontSize: 11, lineHeight: 16, textAlign: "center" });
  });
  it.each([true, false, null].flatMap(granted => [true, false].map(loaded => ({ granted, loaded }))))("keeps permission/loading state %j", options => {
    const { tree, getPrefs, permissions } = renderNotifications(3.571, options);
    expect(ofType(tree, "Text").filter(node => label(node) === t("notifications.osOffBanner"))).toHaveLength(options.granted === false ? 1 : 0);
    expect(ofType(tree, "Toggle").map(node => node.props.disabled)).toEqual(Array(4).fill(!options.loaded || options.granted !== true));
    expect(getPrefs).not.toHaveBeenCalled();
    expect(permissions).not.toHaveBeenCalled();
  });
});

describe("large-text source mutation rejection", () => {
  it("rejects removal of the greeting reconciliation key from actual TSX", () => {
    const before = 'key={largeText ? "greet-large" : "greet-compact"}';
    expect(source.dashboard).toContain(before);
    const code = compile(source.dashboard.replace(before, ""), ["KpiTile", "DashboardScreen"]);
    const result = renderDashboard(3.571, { health: { activeRuns: 0, pendingApprovals: 0 } }, code);
    expect(() => assertGreeting(result.tree, t("dashboard.updatedAt", { time: "fixture time" }), true)).toThrow();
  });
  const dashboardMutations = [
    ["threshold includes exactly 1.5", "fontScale >= 1.5", "fontScale > 1.5", 1.5],
    ["expanded header remains in scroll", "{largeText && <View style={{ marginHorizontal: -16 }}>{header}</View>}", "{false && <View style={{ marginHorizontal: -16 }}>{header}</View>}", 3.571],
    ["every KPI uses full width", 'flexBasis: largeText ? "100%" : "48%"', 'flexBasis: "48%"', 3.571],
    ["large KPI label stays uncapped", "numberOfLines={largeText ? undefined : 2}", "numberOfLines={2}", 3.571],
  ] as const;
  it.each(dashboardMutations)("rejects changed dashboard %s", (_name, before, after, scale) => {
    expect(source.dashboard).toContain(before);
    // Replace one occurrence: a single regressed KPI must fail, not only all four.
    const code = compile(source.dashboard.replace(before, after), ["KpiTile", "DashboardScreen"]);
    expect(() => assertDashboardLayout(renderDashboard(scale, {}, code).tree, true)).toThrow();
  });
  it.each([
    ["threshold", "fontScale >= 1.5", "fontScale > 1.5", 1.5],
    ["stacked banner", 'flexDirection: largeText ? "column" : "row"', 'flexDirection: "row"', 3.571],
    ["full-width description", "flex: largeText ? undefined : 1", "flex: 1", 3.571],
  ] as const)("rejects changed Notifications %s", (_name, before, after, scale) => {
    expect(source.notifications).toContain(before);
    const code = compile(source.notifications.replace(before, after), ["NotificationsSettings"]);
    expect(() => assertBanner(renderNotifications(scale, {}, code).tree, true)).toThrow();
  });
  it("rejects an expanded-title line cap on the actual Text", () => {
    const before = "          <Text\n            style={{";
    expect(source.header).toContain(before);
    const code = compile(source.header.replace(before, "          <Text numberOfLines={2}\n            style={{"), ["Header"]);
    const tree = renderHeader({ title: "full title", expanded: true }, code);
    expect(() => expect(textNode(tree, "full title").props.numberOfLines).toBeUndefined()).toThrow();
  });
  it("never adds an app font-scaling opt-out or multiplier", () => {
    Object.values(source).forEach(text => expect(text).not.toMatch(/allowFontScaling|maxFontSizeMultiplier|fontSizeMultiplier|adjustsFontSizeToFit/));
  });
});
