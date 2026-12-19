import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ts from "typescript";

vi.mock("react-native", () => ({
  I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn(), isRTL: false }, Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
import { setLocale, t } from "./i18n";
import { DRAWER_LIST_ITEMS, isItemActive, isRouteActive } from "./drawer";
import { decisionQueueBadgeLabel } from "./decisionQueue";
import { hookRuntime } from "./decisionQueue-hook-harness";

// BRA-241 PR-3: draw the real TypeScript source of DrawerHost (components/DrawerHost.tsx) with a controlled hook
// runtime and the real translator, and read the Approvals row. Source-level evidence, NOT React Native mounting
// or VoiceOver output.
const repo = new URL("../", import.meta.url);
const file = ts.createSourceFile("DrawerHost.tsx", readFileSync(new URL("components/DrawerHost.tsx", repo), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const decl = file.statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === "DrawerHost");
if (!decl) throw Error("Missing actual declaration: DrawerHost");
const code = ts.transpileModule(decl.getText(file), { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
} }).outputText.replace(/^"use strict";\s*/, "").replace(/^Object\.defineProperty\(exports.*$/m, "").replace(/^exports\.\w+ = .*$/m, "").trim();

type El = { type: unknown; props: Record<string, any>; children: unknown[] };
const element = (type: unknown, props: Record<string, any> | null, ...children: unknown[]): El => ({ type, props: props ?? {}, children });
const all = (v: unknown): El[] => Array.isArray(v) ? v.flatMap(all) : v && typeof v === "object" && "type" in v ? [v as El, ...(v as El).children.flatMap(all)] : [];
const textOf = (n: El): string => n.children.filter((c) => typeof c === "string").join("");
const colors = new Proxy({}, { get: () => "#222222" });

function drawDrawer(badge: { count: number; text: string | undefined }) {
  const rt = hookRuntime();
  class Value { setValue() {} interpolate() { return 0; } }
  const explicit: Record<string, unknown> = {
    element, Fragment: "Fragment", ...rt.react,
    useTheme: () => ({ colors }), useT: () => t,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0 }), useWindowDimensions: () => ({ width: 390 }),
    useRouter: () => ({ replace: () => {}, push: () => {} }), usePathname: () => "/(tabs)/home",
    useAppStore: (sel: (s: unknown) => unknown) => sel({ user: { email: "a@b.c" }, reduceMotionPref: false, token: "tok" }),
    useReducedMotion: () => false,
    Animated: { Value, timing: () => ({ start: () => {} }) },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    I18nManager: { isRTL: false }, Platform: { OS: "ios" },
    DRAWER_LIST_ITEMS, isItemActive, isRouteActive, decisionQueueBadgeLabel,
    initials: () => "A", useDecisionQueueBadge: () => badge,
    DrawerChromeContext: { Provider: "Provider" },
    Pressable: "Pressable", Text: "Text", View: "View", ScrollView: "ScrollView", AnimatedView: "AnimatedView",
    DrawerExtras: "DrawerExtras", DrawerSettingsButton: "DrawerSettingsButton",
    Math, String,
  };
  const scope = new Proxy({}, {
    has: (_o, k) => typeof k === "string" && (k in explicit || (!(k in globalThis) && /^[A-Za-z_$][\w$]*$/.test(k))),
    get: (_o, k) => (typeof k === "string" && k in explicit ? explicit[k] : "Stub"),
  });
  const Drawer = runInNewContext(`(function(scope){ with (scope) { return (${code}); } })`, { Math, Number, String, Array, Object })(scope) as (p: any) => El;
  rt.begin();
  return all(Drawer({ children: null }));
}

const rowFor = (drawn: El[], key: string) => {
  const item = DRAWER_LIST_ITEMS.find((i) => i.key === key)!;
  const name = t(item.labelKey);
  return drawn.find((n) => n.type === "Pressable" && (n.props.accessibilityLabel === name || String(n.props.accessibilityLabel).startsWith(`${name}, `)))!;
};
const rowBadge = (row: El) => all(row.children).filter((n) => n.type === "View" && n.props.style?.borderRadius === 11);

beforeEach(() => { setLocale("en", { persist: false }); });

describe("Drawer Approvals row", () => {
  const approvalsName = () => t("tab.approvals");

  it.each(["4", "99+", "25+"])("badge text %s: the badge View and its text are drawn; the label is '<Approvals>, <badge label>'", (text) => {
    const row = rowFor(drawDrawer({ count: 4, text }), "approvals");
    const badges = rowBadge(row);
    expect(badges).toHaveLength(1);
    expect(all(badges[0].children).filter((n) => n.type === "Text").map(textOf)).toEqual([text]);
    expect(row.props.accessibilityLabel).toBe(`${approvalsName()}, ${t("approvals.badgeA11y", { n: text })}`);
    expect(row.props.accessibilityLabel).toContain(`Waiting for your decision: ${text}`);
  });

  it("no badge (flag off or count 0): no badge View and the label is only the row name", () => {
    const row = rowFor(drawDrawer({ count: 0, text: undefined }), "approvals");
    expect(rowBadge(row)).toHaveLength(0);
    expect(row.props.accessibilityLabel).toBe(approvalsName());
    expect(all(row.children).filter((n) => n.type === "Text").map(textOf)).toEqual([approvalsName()]);
  });

  it("other rows never carry a badge, even when a badge exists", () => {
    const drawn = drawDrawer({ count: 4, text: "4" });
    for (const item of DRAWER_LIST_ITEMS.filter((i) => i.key !== "approvals")) {
      const row = rowFor(drawn, item.key);
      expect(rowBadge(row)).toHaveLength(0);
      expect(row.props.accessibilityLabel).toBe(t(item.labelKey));
    }
  });
});
