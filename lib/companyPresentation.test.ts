import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import * as presentation from "./presentationLabels";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";

const states = [
  ["ACTIVE", "status.active", "active"],
  ["PAUSED", "status.paused", "paused"],
  ["DRAFT", "status.draft", "draft"],
  ["ARCHIVED", "status.archived", "archived"],
] as const;
const unknowns = ["IDLE", "future", "UNKNOWN", "__proto__", "constructor", "toString", "hasOwnProperty", "", null, undefined, 1, {}, Object.create(null), ["ACTIVE"]];
const expectedLabels = {
  en: ["Active", "Paused", "Draft", "Archived", "Unknown"],
  tr: ["Aktif", "Duraklatıldı", "Taslak", "Arşivlendi", "Bilinmiyor"],
  es: ["Activo", "En pausa", "Borrador", "Archivado", "Desconocido"],
  de: ["Aktiv", "Pausiert", "Entwurf", "Archiviert", "Unbekannt"],
  fr: ["Actif", "En pause", "Brouillon", "Archivé", "Inconnu"],
  ar: ["نشط", "متوقف مؤقتًا", "مسودة", "مؤرشف", "غير معروف"],
};
const expectedAgentCount = { en: "2 agents", tr: "2 ajan", es: "2 agentes", de: "2 Agenten", fr: "2 agents", ar: "2 وكلاء" };

const text = readFileSync(new URL("../app/companies/[id].tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("company.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const detail = source.statements.find(
  (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "CompanyDetail",
);
if (!detail) throw new Error("CompanyDetail source function is missing");
// Execute the actual conditional JSX and action closures like draftReporting.test.
// Hooks/native elements are controlled Node fixtures, not a native mount or UI proof.
const compiled = ts.transpileModule(detail.getText(source), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
  },
}).outputText;

type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
type AlertButton = { text: string; style?: string; onPress?: () => void | Promise<void> };
const colors = { purpleBright: "existing-purple", textMuted: "existing-muted", textPrimary: "existing-primary" };
function elements(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("type" in tree)) return [];
  const node = tree as Node;
  return [node, ...node.children.flatMap(elements)];
}

function renderDetail(status: unknown, options: { locale?: (typeof SUPPORTED_LOCALES)[number]; agents?: number; absent?: boolean; loaded?: boolean; acting?: boolean } = {}) {
  setLocale(options.locale ?? "en", { persist: false });
  const company = options.absent ? null : {
    id: "company-id", name: "Fixture company", status, description: null,
    agents: Array.from({ length: options.agents ?? 0 }, (_, i) => ({ id: `agent-${i}`, name: `Agent ${i}`, status: "IDLE" })),
    pipelines: [],
    // Deliberately different from agents.length: preserve the existing count source.
    agentCount: 99,
  };
  const state = [company, [], options.loaded ?? true, false, options.acting ?? false];
  let stateIndex = 0;
  const alert = vi.fn<(title: string, body: string, buttons: AlertButton[]) => void>();
  const api = {
    getCompany: vi.fn(), companyActivity: vi.fn(),
    setCompanyStatus: vi.fn(async (_token: string, _id: string, next: string) => ({ status: next })),
    archiveCompany: vi.fn(async () => undefined),
  };
  const back = vi.fn();
  const effect = vi.fn();
  const render = runInNewContext(`${compiled}\nCompanyDetail;`, {
    exports: {},
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({ type, props: props ?? {}, children }),
    Fragment: "Fragment",
    useTheme: () => ({ colors }), useT: () => t,
    useState: () => [state[stateIndex++], vi.fn()],
    useCallback: (callback: unknown) => callback, useEffect: effect,
    useLocalSearchParams: () => ({ id: "company-id" }), useRouter: () => ({ back }),
    useAppStore: (selector: (store: { token: string }) => unknown) => selector({ token: "fixture-only-token" }),
    getCompanyPresentation: presentation.getCompanyPresentation,
    getAgentActivity: () => "Idle", radii: { lg: 16 }, api, Alert: { alert },
    Haptics: { notificationAsync: vi.fn(), NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" } },
    errorMessage: (_error: unknown, fallback: string) => fallback,
    ...Object.fromEntries(["View", "Text", "ScrollView", "RefreshControl", "MeshBackground", "BackHeader", "StatusDot", "Skeleton", "EmptyState", "GlassCard", "Pill", "SectionHead", "AgentCard", "ActivityNode", "Button", "PipelineRow"].map(name => [name, name])),
  }) as () => Node;
  const nodes = elements(render());
  const header = nodes.find(node => node.type === "BackHeader");
  expect(header).toBeDefined();
  const title = elements(header!.props.title);
  const titleTexts = title.filter(node => node.type === "Text");
  return { nodes, header: header!, title, titleTexts, api, alert, back };
}

describe("company status presentation", () => {
  it.each(states)("%s has its own existing label and semantic dot", (status, labelKey, dotStatus) => {
    expect(presentation.getCompanyPresentation(status)).toEqual({ labelKey, dotStatus });
  });
  it.each(unknowns)("unknown input %j stays neutral", value => {
    expect(presentation.getCompanyPresentation(value)).toEqual({ labelKey: "status.unknown", dotStatus: "cancelled" });
  });
});

describe("actual company detail TSX header", () => {
  it("imports the shared company presentation helper", () => {
    expect(text).toMatch(/import\s*\{\s*getCompanyPresentation\s*\}\s*from\s*["']\.\.\/\.\.\/lib\/presentationLabels["']/);
  });
  it.each(SUPPORTED_LOCALES.flatMap(locale => states.map(([status, , dotStatus], index) => ({ locale, status, dotStatus, index }))))(
    "$locale $status has no live ping and preserves header geometry/count", ({ locale, status, dotStatus, index }) => {
      for (const agents of [0, 2]) {
        const { title, titleTexts, nodes, api, alert } = renderDetail(status, { locale, agents });
        expect(titleTexts).toHaveLength(2);
        expect(titleTexts[0].children).toEqual(["Fixture company"]);
        expect(titleTexts[0].props).toEqual({ numberOfLines: 1, style: {
          fontFamily: "SpaceGrotesk_700Bold", fontWeight: "700", fontSize: 20,
          color: colors.textPrimary, letterSpacing: 0,
        } });
        expect(titleTexts[1].children.join("")).toBe(expectedLabels[locale][index] + (agents ? ` · ${expectedAgentCount[locale]}` : ""));
        expect(titleTexts[1].props.style).toEqual({ fontSize: 12, color: status === "ACTIVE" ? colors.purpleBright : colors.textMuted, fontFamily: "Inter_400Regular", letterSpacing: 0 });
        expect(title.filter(node => node.type === "View").map(node => node.props.style)).toEqual([{ gap: 2 }, { flexDirection: "row", alignItems: "center", gap: 6 }]);
        const dots = title.filter(node => node.type === "StatusDot");
        expect(dots).toHaveLength(1);
        expect(dots[0].props).toEqual({ status: dotStatus, size: 7 });
        expect(dots[0].props.ping).toBeUndefined();
        expect(nodes.filter(node => node.type === "AgentCard")).toHaveLength(agents);
        expect(api.getCompany).not.toHaveBeenCalled();
        expect(api.setCompanyStatus).not.toHaveBeenCalled();
        expect(api.archiveCompany).not.toHaveBeenCalled();
        expect(alert).not.toHaveBeenCalled();
      }
  });
  it.each(SUPPORTED_LOCALES)("%s keeps unknown/prototype/null status values neutral", locale => {
    for (const unknown of unknowns) {
      const { title, titleTexts } = renderDetail(unknown, { locale });
      expect(titleTexts[1].children.join("")).toBe(expectedLabels[locale][4]);
      expect(title.filter(node => node.type === "StatusDot")[0].props).toEqual({ status: "cancelled", size: 7 });
      expect((titleTexts[1].props.style as Record<string, unknown>).color).toBe(colors.textMuted);
    }
  });

  it.each([{ absent: true }, { absent: true, loaded: false }, { loaded: false }])("keeps a missing/unloaded instance out of the status header: %j", options => {
    const { header, title, nodes } = renderDetail(null, options);
    expect(header.props.title).toBeUndefined();
    expect(title).toEqual([]);
    expect(nodes.filter(node => node.type === "Button")).toEqual([]);
    expect(nodes.filter(node => node.type === "EmptyState")).toHaveLength(options.loaded === false ? 0 : 1);
    expect(nodes.filter(node => node.type === "Skeleton")).toHaveLength(options.loaded === false ? 3 : 0);
  });

  it.each([...states.map(([status]) => status), "IDLE"])("retains the existing action/archive guards for %s", async status => {
    const { nodes, api, alert, back } = renderDetail(status);
    const buttons = nodes.filter(node => node.type === "Button");
    if (status === "ARCHIVED") {
      expect(buttons).toEqual([]);
      return;
    }
    expect(buttons.map(node => node.children.join(""))).toEqual([t(status === "ACTIVE" ? "companyDetail.pause" : "companyDetail.resume"), t("companyDetail.archive")]);
    expect(buttons[0].props).toMatchObject({ variant: "ghost", icon: status === "ACTIVE" ? "pause" : "play_arrow", loading: false, style: { flex: 1 }, fullWidth: true });
    await (buttons[0].props.onPress as () => Promise<void>)();
    expect(api.setCompanyStatus).toHaveBeenCalledExactlyOnceWith("fixture-only-token", "company-id", status === "ACTIVE" ? "PAUSED" : "ACTIVE");
    expect(buttons[1].props).toMatchObject({ variant: "danger", icon: "archive", disabled: false, fullWidth: true, style: { marginTop: 4 } });
    (buttons[1].props.onPress as () => void)();
    expect(api.archiveCompany).not.toHaveBeenCalled();
    const [title, body, choices] = alert.mock.calls[0];
    expect([title, body]).toEqual([t("companyDetail.archiveTitle"), t("companyDetail.archiveBody")]);
    expect(choices.find(choice => choice.style === "cancel")?.text).toBe(t("common.cancel"));
    expect(choices.find(choice => choice.style === "destructive")?.text).toBe(t("companyDetail.archive"));
    await choices.find(choice => choice.style === "destructive")?.onPress?.();
    expect(api.archiveCompany).toHaveBeenCalledExactlyOnceWith("fixture-only-token", "company-id");
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("retains the acting guard and disables archive during mutation", async () => {
    const { nodes, api } = renderDetail("ACTIVE", { acting: true });
    const buttons = nodes.filter(node => node.type === "Button");
    expect(buttons[0].props.loading).toBe(true);
    expect(buttons[1].props.disabled).toBe(true);
    await (buttons[0].props.onPress as () => Promise<void>)();
    expect(api.setCompanyStatus).not.toHaveBeenCalled();
  });
});
