import { SAVED_MEMORY_READ } from "./savedMemory";
import { MEMORY_CONSENT_PREVIEW } from "./memoryConsent";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { COMPANY_MASCOT } from "./brandMotion";
import * as presentation from "./presentationLabels";
import { describeAction } from "./theme";
import { getPalette } from "./palette";
import type { CompanyActivityItem } from "./api";

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { SUPPORTED_LOCALES, getLocale, setLocale, t } from "./i18n";

const states = [
  ["ACTIVE", "status.active", "active"],
  ["PAUSED", "status.paused", "paused"],
  ["DRAFT", "status.draft", "draft"],
  ["ARCHIVED", "status.archived", "archived"],
] as const;
const unknowns = ["IDLE", "future", "UNKNOWN", "__proto__", "constructor", "toString", "hasOwnProperty", "", null, undefined, 1, {}, Object.create(null), ["ACTIVE"]];
const expectedLabels = {
  it: ["Attivo", "In pausa", "Bozza", "Archiviato", "Sconosciuto"],
  ko: ["활성", "일시 중지됨", "초안", "보관됨", "알 수 없음"],
  id: ["Aktif", "Dijeda", "Draf", "Diarsipkan", "Tidak diketahui"],
  pl: ["Aktywne", "Wstrzymane", "Wersja robocza", "Zarchiwizowane", "Nieznane"],
  hi: ["सक्रिय", "विराम दिया गया", "ड्राफ़्ट", "संग्रहीत", "अज्ञात"],
  "zh-Hans": ["活跃", "已暂停", "草稿", "已归档", "未知"],
  "pt-BR": ["Ativo", "Pausado", "Rascunho", "Arquivado", "Desconhecido"],
  ja: ["有効", "一時停止中", "下書き", "アーカイブ済み", "不明"],
  en: ["Active", "Paused", "Draft", "Archived", "Unknown"],
  tr: ["Aktif", "Duraklatıldı", "Taslak", "Arşivlendi", "Bilinmiyor"],
  "es-419": ["Activo", "En pausa", "Borrador", "Archivado", "Desconocido"],
  de: ["Aktiv", "Pausiert", "Entwurf", "Archiviert", "Unbekannt"],
  fr: ["Actif", "En pause", "Brouillon", "Archivé", "Inconnu"],
  ar: ["نشط", "متوقف مؤقتًا", "مسودة", "مؤرشف", "غير معروف"],
};
const expectedAgentCount = { it: "Agenti: 2", ko: "에이전트 2개", id: "Agen: 2", pl: "2 agenci", hi: "एजेंट: 2", "zh-Hans": "2 个智能体", "pt-BR": "2 agentes", ja: "2個のエージェント", en: "2 agents", tr: "2 ajan", "es-419": "2 agentes", de: "2 Agenten", fr: "2 agents", ar: "وكيلان" };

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
const card = source.statements.find(
  (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "AgentCard",
);
if (!card) throw new Error("AgentCard source function is missing");
const compiledCard = ts.transpileModule(card.getText(source), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
  },
}).outputText;
const activityNode = source.statements.find(
  (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "ActivityNode",
);
if (!activityNode) throw new Error("ActivityNode source function is missing");
const compiledActivity = ts.transpileModule(activityNode.getText(source), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
  },
}).outputText;

type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
const pillSource = ts.createSourceFile("Pill.tsx", readFileSync(new URL("../components/Pill.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const pill = pillSource.statements.find(
  (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "Pill",
);
if (!pill) throw new Error("Pill source function is missing");
const compiledPill = ts.transpileModule(pill.getText(pillSource), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.React, jsxFactory: "element",
  },
}).outputText;
// Execute the production Pill body, including its final Text props. No native
// casing is simulated: the caller must supply final text and disable recasing.
const renderPill = runInNewContext(`${compiledPill}\nPill;`, {
  exports: {}, View: "View", Text: "Text", useTheme: () => ({ colors: getPalette("light") }),
  element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({ type, props: props ?? {}, children }),
}) as (props: Record<string, unknown>) => Node;

function finalPillText(node: Node): Node {
  const tree = renderPill({ ...node.props, children: node.children.length === 1 ? node.children[0] : node.children });
  const texts = elements(tree).filter(child => child.type === "Text");
  expect(texts).toHaveLength(1);
  return texts[0];
}

type AlertButton = { text: string; style?: string; onPress?: () => void | Promise<void> };
const colors = { secondary: "existing-purple", textMuted: "existing-muted", textPrimary: "existing-primary" };
function elements(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("type" in tree)) return [];
  const node = tree as Node;
  return [node, ...node.children.flatMap(elements)];
}

function renderDetail(status: unknown, options: { locale?: (typeof SUPPORTED_LOCALES)[number]; agents?: number; mascot?: boolean; memory?: boolean; saved?: boolean; memoryApi?: boolean; rooms?: boolean; absent?: boolean; loaded?: boolean; acting?: boolean; fontScale?: number; primitives?: string[] } = {}) {
  setLocale(options.locale ?? "en", { persist: false });
  const company = options.absent ? null : {
    id: "company-id", name: "Fixture company", status, description: options.primitives ? "Customer description unchanged" : null,
    primitives: options.primitives ?? [],
    agents: Array.from({ length: options.agents ?? 0 }, (_, i) => ({ id: `agent-${i}`, name: `Agent ${i}`, status: "IDLE" })),
    pipelines: [],
    // Deliberately different from agents.length: preserve the existing count source.
    agentCount: 99,
  };
  const state = [company, [], options.loaded ?? true, false, options.acting ?? false, false];
  const review = { cancel: vi.fn() };
  const previous = { current: null };
  let stateIndex = 0;
  const alert = vi.fn<(title: string, body: string, buttons: AlertButton[]) => void>();
  const api = {
    getCompany: vi.fn(), companyActivity: vi.fn(),
    setCompanyStatus: vi.fn(async (_token: string, _id: string, next: string) => ({ success: true, status: next })),
    archiveCompany: vi.fn(async () => undefined),
  };
  const back = vi.fn();
  const effect = vi.fn();
  const render = runInNewContext(`${compiled}\nCompanyDetail;`, {
    exports: {},
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({ type, props: props ?? {}, children }),
    TEAM_ROOMS: options.rooms ?? false, TeamRoom: "TeamRoom",
    MEMORY_API: options.memoryApi ?? false, MemoryApiPanel: "MemoryApiPanel",
    SAVED_MEMORY_READ: options.saved ?? SAVED_MEMORY_READ, SavedMemory: "SavedMemory",
    MemoryReviewContext: {}, useContext: () => review, useRef: () => previous,
    useLayoutEffect: (fn: () => void) => fn(),
    MEMORY_CONSENT_PREVIEW: options.memory ?? MEMORY_CONSENT_PREVIEW, MemoryConsent: "MemoryConsent",
    Fragment: "Fragment", BrandMascot: "BrandMascot", COMPANY_MASCOT: options.mascot ?? COMPANY_MASCOT,
    Platform: { OS: "ios" }, useRevealAboveKeyboard: () => ({ scroll: {}, section: {} }),
    useTheme: () => ({ colors }), useT: () => t, useLocale: () => getLocale(),
    useWindowDimensions: () => ({ fontScale: options.fontScale ?? 1 }),
    useState: () => {
      const index = stateIndex++;
      return [state[index], (next: unknown) => { state[index] = typeof next === "function" ? next(state[index]) : next; }];
    },
    useCallback: (callback: unknown) => callback, useEffect: effect,
    useLocalSearchParams: () => ({ id: "company-id" }), useRouter: () => ({ back }),
    useAppStore: (selector: (store: { token: string }) => unknown) => selector({ token: "fixture-only-token" }),
    getCompanyPresentation: presentation.getCompanyPresentation,
    getPrimitiveLabel: presentation.getPrimitiveLabel,
    getAgentActivity: () => "Idle", radii: { lg: 16 }, api, Alert: { alert },
    Haptics: { notificationAsync: vi.fn(), NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" } },
    OfflineBlockedError: class extends Error {},
    errorMessage: (_error: unknown, fallback: string) => fallback,
    ...Object.fromEntries(["View", "Text", "KeyboardAvoidingView", "ScrollView", "RefreshControl", "MeshBackground", "BackHeader", "StatusDot", "Skeleton", "EmptyState", "GlassCard", "Pill", "SectionHead", "AgentCard", "ActivityNode", "Button", "PipelineRow", "ModelLimitsSection", "AgentModelSection", "LimitRaiseSection"].map(name => [name, name])),
  }) as () => Node;
  const nodes = elements(render());
  const header = nodes.find(node => node.type === "BackHeader");
  expect(header).toBeDefined();
  const title = elements(header!.props.title);
  const titleTexts = title.filter(node => node.type === "Text");
  const rerender = () => { stateIndex = 0; return elements(render()); };
  return { nodes, review, header: header!, title, titleTexts, api, alert, back, company, state, rerender };
}

it("keeps saved memory independent of consent and removes it on company denial", async () => {
  expect(renderDetail("ACTIVE").nodes.some(n => n.type === "SavedMemory")).toBe(false);
  expect(renderDetail("ACTIVE", { memoryApi: true }).nodes.some(n => n.type === "MemoryApiPanel")).toBe(false);
  expect(renderDetail("ACTIVE", { saved: true, memoryApi: true }).nodes.find(n => n.type === "MemoryApiPanel")?.props.companyId).toBe("company-id");
  const f = renderDetail("ACTIVE", { saved: true });
  expect(f.nodes.find(n => n.type === "SavedMemory")?.props.companyId).toBe("company-id");
  expect(f.nodes.some(n => n.type === "MemoryConsent")).toBe(false);
  f.api.getCompany.mockRejectedValueOnce({ status: 404 });
  f.api.companyActivity.mockResolvedValueOnce({ items: [] });
  const refresh = f.nodes.find(n => n.type === "ScrollView")!.props.refreshControl as Node;
  await (refresh.props.onRefresh as () => Promise<void>)();
  expect(f.rerender().some(n => n.type === "SavedMemory")).toBe(false);
});

it("only hosts local memory review on the active company when enabled", () => {
  const cards = (status: string, memory?: boolean) => renderDetail(status, { memory }).nodes.filter(n => n.type === "MemoryConsent");
  expect(cards("ACTIVE")).toHaveLength(0);
  expect(cards("ARCHIVED", true)).toHaveLength(0);
  expect(cards("ACTIVE", true)[0].props.company).toMatchObject({ id: "company-id" });
});

it.each([403, 404, 0])("revokes memory after company read failure %i", async status => {
  const f = renderDetail("ACTIVE", { memory: true });
  f.api.getCompany.mockRejectedValueOnce({ status });
  f.api.companyActivity.mockResolvedValueOnce({ items: [] });
  const refresh = f.nodes.find(n => n.type === "ScrollView")!.props.refreshControl as Node;
  await (refresh.props.onRefresh as () => Promise<void>)();
  expect(f.review.cancel).toHaveBeenCalled();
  expect(f.rerender().some(n => n.type === "MemoryConsent")).toBe(false);
});

it("retires the review when the company pauses", async () => {
  const f = renderDetail("ACTIVE", { memory: true });
  await (f.nodes.find(n => n.type === "Button")!.props.onPress as () => Promise<void>)();
  expect(f.review.cancel).toHaveBeenCalled();
  expect(f.rerender().some(n => n.type === "MemoryConsent")).toBe(false);
});

it("shows one idle company mascot only for enabled populated teams", () => {
  for (const mascot of [undefined, true]) {
    for (const agents of [0, 3]) {
      const { nodes } = renderDetail("ACTIVE", { agents, mascot });
      const marks = nodes.filter(n => n.type === "BrandMascot");
      expect(marks).toHaveLength(mascot && agents ? 1 : 0);
      if (marks.length) expect(marks[0]?.props).toMatchObject({ state: "idle", size: 32 });
      expect(nodes.filter(n => n.type === "AgentCard")).toHaveLength(agents);
    }
  }
});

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
    expect(text).toMatch(/import\s*\{[^}]*\bgetCompanyPresentation\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/lib\/presentationLabels["']/);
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
        expect(titleTexts[1].props.style).toEqual({ fontSize: 12, color: status === "ACTIVE" ? colors.secondary : colors.textMuted, fontFamily: "Inter_400Regular", letterSpacing: 0, flexShrink: 1, minWidth: 0 });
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

  it.each([...states.map(([status]) => status), "IDLE"])("offers only valid lifecycle transitions and preserves archive for %s", async status => {
    const { nodes, api, alert, back } = renderDetail(status);
    const buttons = nodes.filter(node => node.type === "Button");
    if (status === "ARCHIVED") {
      expect(buttons).toEqual([]);
      return;
    }
    const canToggle = status === "ACTIVE" || status === "PAUSED";
    expect(buttons.map(node => node.children.join(""))).toEqual([
      ...(canToggle ? [t(status === "ACTIVE" ? "companyDetail.pause" : "companyDetail.resume")] : []),
      t("companyDetail.archive"),
    ]);
    if (canToggle) {
      expect(buttons[0].props).toMatchObject({ variant: "ghost", icon: status === "ACTIVE" ? "pause" : "play_arrow", loading: false, style: { flex: 1 }, fullWidth: true });
      await (buttons[0].props.onPress as () => Promise<void>)();
      expect(api.setCompanyStatus).toHaveBeenCalledExactlyOnceWith("fixture-only-token", "company-id", status === "ACTIVE" ? "PAUSED" : "ACTIVE");
    } else expect(api.setCompanyStatus).not.toHaveBeenCalled();
    const archiveButton = buttons[buttons.length - 1];
    expect(archiveButton.props).toMatchObject({ variant: "danger", icon: "archive", disabled: false, fullWidth: true, style: { marginTop: 4 } });
    (archiveButton.props.onPress as () => void)();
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

describe("actual company text at the existing accessibility breakpoint", () => {
  it.each(["ACTIVE", "PAUSED"])("uses verified returned state and updates controls after %s", async status => {
    const fixture = renderDetail(status);
    const next = status === "ACTIVE" ? "PAUSED" : "ACTIVE";
    await (fixture.nodes.find(node => node.type === "Button")!.props.onPress as () => Promise<void>)();
    expect((fixture.state[0] as { status: string }).status).toBe(next);
    const labels = fixture.rerender().filter(node => node.type === "Button").map(node => node.children.join(""));
    expect(labels[0]).toBe(t(next === "ACTIVE" ? "companyDetail.pause" : "companyDetail.resume"));
  });

  it.each(["PAUSED", "DRAFT", "ARCHIVED", "UNKNOWN", undefined])("a stale ACTIVE closure cannot pause %s", async status => {
    const fixture = renderDetail("ACTIVE");
    fixture.company!.status = status;
    await (fixture.nodes.find(node => node.type === "Button")!.props.onPress as () => Promise<void>)();
    expect(fixture.api.setCompanyStatus).not.toHaveBeenCalled();
  });

  it.each([{ success: false, status: "PAUSED" }, { success: true, status: "ACTIVE" }, { success: true }, null])("does not invent success for invalid lifecycle response %j", async response => {
    const fixture = renderDetail("ACTIVE");
    fixture.api.setCompanyStatus.mockResolvedValueOnce(response as never);
    await (fixture.nodes.find(node => node.type === "Button")!.props.onPress as () => Promise<void>)();
    expect((fixture.state[0] as { status: string }).status).toBe("ACTIVE");
    expect(fixture.alert).toHaveBeenCalledExactlyOnceWith(t("common.error"), t("companyDetail.updateStatusFailed"));
    expect(fixture.state[4]).toBe(false);
  });

  it.each(([
    ["en", ["Acquisition", "Sales", "Delivery", "Content", "Operations", "Finance", "Analytics", "Memory", "Governance"], ["ACQUISITION", "SALES", "DELIVERY", "CONTENT", "OPERATIONS", "FINANCE", "ANALYTICS", "MEMORY", "GOVERNANCE"]],
    ["tr", ["Müşteri edinimi", "Satış", "Teslimat", "İçerik", "Operasyonlar", "Finans", "Analiz", "Bellek", "Yönetişim"], ["MÜŞTERİ EDİNİMİ", "SATIŞ", "TESLİMAT", "İÇERİK", "OPERASYONLAR", "FİNANS", "ANALİZ", "BELLEK", "YÖNETİŞİM"]],
    ["es-419", ["Captación", "Ventas", "Entrega", "Contenido", "Operaciones", "Finanzas", "Análisis", "Memoria", "Gobernanza"], ["CAPTACIÓN", "VENTAS", "ENTREGA", "CONTENIDO", "OPERACIONES", "FINANZAS", "ANÁLISIS", "MEMORIA", "GOBERNANZA"]],
    ["de", ["Kundengewinnung", "Vertrieb", "Auslieferung", "Inhalte", "Betrieb", "Finanzen", "Analysen", "Gedächtnis", "Governance"], ["KUNDENGEWINNUNG", "VERTRIEB", "AUSLIEFERUNG", "INHALTE", "BETRIEB", "FINANZEN", "ANALYSEN", "GEDÄCHTNIS", "GOVERNANCE"]],
    ["fr", ["Acquisition", "Ventes", "Livraison", "Contenu", "Opérations", "Finances", "Analyse", "Mémoire", "Gouvernance"], ["ACQUISITION", "VENTES", "LIVRAISON", "CONTENU", "OPÉRATIONS", "FINANCES", "ANALYSE", "MÉMOIRE", "GOUVERNANCE"]],
    ["ar", ["اكتساب العملاء", "المبيعات", "التسليم", "المحتوى", "العمليات", "الشؤون المالية", "التحليلات", "الذاكرة", "الحوكمة"], ["اكتساب العملاء", "المبيعات", "التسليم", "المحتوى", "العمليات", "الشؤون المالية", "التحليلات", "الذاكرة", "الحوكمة"]],
  ] as const))("%s localizes exactly nine fixed primitives and leaves arbitrary labels/names untouched", (locale, labels, uppercase) => {
    const known = ["ACQUISITION", "SALES", "DELIVERY", "CONTENT", "OPERATIONS", "FINANCE", "ANALYTICS", "MEMORY", "GOVERNANCE"];
    const future = ["CUSTOM_PRIMITIVE", "Sales", "__proto__", "constructor", "Customer label — اسم"];
    const fixture = renderDetail("ACTIVE", { locale, primitives: [...known, ...future] });
    const renderedTexts = fixture.nodes.filter(node => node.type === "Pill").map(finalPillText);
    expect(renderedTexts.map(node => node.children.join(""))).toEqual([...uppercase, ...future]);
    for (const node of renderedTexts) expect(node.props.style).toMatchObject({ textTransform: "none" });
    expect(fixture.titleTexts[0].children).toEqual(["Fixture company"]);
    expect(fixture.nodes.some(node => node.type === "Text" && node.children.join("") === "Customer description unchanged")).toBe(true);
    for (let index = 0; index < known.length; index++) {
      expect(presentation.getPrimitiveLabel(known[index], t)).toBe(labels[index]);
      expect(presentation.getPrimitiveLabel(known[index], t, locale)).toBe(uppercase[index]);
    }
    for (const value of future) {
      expect(presentation.getPrimitiveLabel(value, t)).toBe(value);
      expect(presentation.getPrimitiveLabel(value, t, locale)).toBe(value);
    }
  });

  it.each([1, 1.499, 1.5, 3.571])("scale %s keeps the full title and reserves the status dot", fontScale => {
    const { titleTexts } = renderDetail("ARCHIVED", { fontScale, agents: 3 });
    expect(titleTexts[0].children).toEqual(["Fixture company"]);
    expect(titleTexts[0].props.numberOfLines).toBe(fontScale >= 1.5 ? undefined : 1);
    expect(titleTexts[1].props.style).toMatchObject({ flexShrink: 1, minWidth: 0 });
  });
  it.each([1, 1.499, 1.5, 3.571])("scale %s preserves three long arbitrary agent names/activity", fontScale => {
    const render = runInNewContext(`${compiledCard}\nAgentCard;`, {
      exports: {}, View: "View", Text: "Text", StatusDot: "StatusDot",
      element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({ type, props: props ?? {}, children }),
      useTheme: () => ({ colors }), useWindowDimensions: () => ({ fontScale }), radii: { md: 12 },
    }) as (props: { name: string; activity: string; running: boolean }) => Node;
    for (const name of ["Content Creator — Customer supplied", "Performance Analyst — Exact Name", "Outreach Specialist — İsim محفوظ"]) {
      for (const running of [false, true]) {
        const activity = "Unmodified activity / غير معروف / Bilinmiyor";
        const tree = render({ name, activity, running });
        const texts = elements(tree).filter(node => node.type === "Text");
        expect(tree.props.style).toMatchObject({ flexBasis: fontScale >= 1.5 ? "100%" : "48%", flexGrow: 1, minWidth: 0 });
        expect((tree.props.style as Record<string, unknown>).flex).toBeUndefined();
        expect(texts.map(node => node.children)).toEqual([[name], [activity]]);
        expect(texts[0].props.numberOfLines).toBeUndefined();
        expect((texts[0].props.style as Record<string, unknown>).textTransform).toBeUndefined();
        expect(texts[1].props.numberOfLines).toBe(fontScale >= 1.5 ? undefined : 2);
        expect(elements(tree).filter(node => node.type === "StatusDot").map(node => node.props)).toEqual(running ? [{ status: "running", ping: true, size: 6 }] : []);
      }
    }
  });
});

describe("actual primitive Pill Text casing", () => {
  it.each([
    ["CONTENT", "İÇERİK"], ["ANALYTICS", "ANALİZ"],
    ["ACQUISITION", "MÜŞTERİ EDİNİMİ"], ["FINANCE", "FİNANS"],
  ])("TR %s reaches the final Text as %s without native recasing", (primitive, expected) => {
    const fixture = renderDetail("ARCHIVED", { locale: "tr", primitives: [primitive] });
    const node = finalPillText(fixture.nodes.find(child => child.type === "Pill")!);
    expect(node.children).toEqual([expected]);
    expect(node.props.style).toMatchObject({ textTransform: "none" });
    expect(fixture.api.setCompanyStatus).not.toHaveBeenCalled();
    expect(fixture.api.archiveCompany).not.toHaveBeenCalled();
  });

  it("uses the current app locale on EN → TR → EN rerenders and preserves custom text", () => {
    const custom = ["ContentCreator", "İstanbul i ı", "Sales", "__proto__", "constructor", ""];
    const fixture = renderDetail("ACTIVE", { locale: "en", primitives: ["CONTENT", "FINANCE", ...custom] });
    for (const [locale, expected] of [
      ["en", ["CONTENT", "FINANCE"]], ["tr", ["İÇERİK", "FİNANS"]], ["en", ["CONTENT", "FINANCE"]],
    ] as const) {
      setLocale(locale, { persist: false });
      const texts = fixture.rerender().filter(node => node.type === "Pill").map(finalPillText);
      expect(texts.map(node => node.children.join(""))).toEqual([...expected, ...custom]);
      for (const node of texts) expect(node.props.style).toMatchObject({ textTransform: "none" });
    }
  });

  it.each([undefined, true])("keeps other Pill consumers' uppercase=%s behavior and presentation", uppercase => {
    const leading: Node = { type: "Icon", props: {}, children: [] };
    const child: Node = { type: "Text", props: {}, children: ["Unmodified child"] };
    const tree = renderPill({ children: child, leading, style: { marginTop: 3 }, ...(uppercase === undefined ? {} : { uppercase }) });
    const palette = getPalette("light");
    expect(tree.children[0]).toBe(leading);
    const textNode = tree.children[1] as Node;
    expect(textNode.children).toEqual([child]);
    expect(textNode.props.style).toEqual({
      color: palette.primary, fontSize: 11, fontWeight: "600", fontFamily: "Inter_600SemiBold",
      letterSpacing: 0.4, textTransform: "uppercase",
    });
    expect(tree.props.style).toEqual([{
      flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 4,
      borderRadius: 999, backgroundColor: palette.selected,
      alignSelf: "flex-start",
    }, { marginTop: 3 }]);
  });

  it("lets an explicit Pill opt-out preserve mixed literal text and its tone", () => {
    const tree = renderPill({ children: "i ı İ I — اسم", uppercase: false, tone: "muted" });
    const node = elements(tree).find(child => child.type === "Text")!;
    expect(node.children).toEqual(["i ı İ I — اسم"]);
    expect(node.props.style).toEqual({
      color: getPalette("light").textSecondary, fontSize: 11, fontWeight: "600",
      fontFamily: "Inter_600SemiBold", letterSpacing: 0.4, textTransform: "none",
    });
  });
});

describe("actual historical ActivityNode never implies present running state", () => {
  it.each([
    "run.start", "run.execute", "run.completed", "run.complete", "run.failed", "run.fail",
    "run.stop", "run.steer", "run_step.complete", "company.archive", "future.run", "startup.custom",
  ])("%s preserves action tone, exact log and timeline layout", action => {
    for (const locale of SUPPORTED_LOCALES) {
      setLocale(locale, { persist: false });
      for (const mode of ["light", "dark"] as const) {
        const palette = getPalette(mode);
        const classify = vi.fn(describeAction);
        const render = runInNewContext(`${compiledActivity}\nActivityNode;`, {
          exports: {}, View: "View", StatusDot: "StatusDot", GlassCard: "GlassCard", CompanyActivityRow: "CompanyActivityRow",
          element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({ type, props: props ?? {}, children }),
          useTheme: () => ({ colors: palette }), describeAction: classify,
        }) as (props: { log: CompanyActivityItem; isLast: boolean }) => Node;
        const log = Object.freeze({ id: "fixture-event", action, actor: "system", summary: "Exact summary — محفوظ", at: "2026-09-09T00:00:00Z" });
        for (const isLast of [false, true]) {
          classify.mockClear();
          const tree = render({ log, isLast });
          const all = elements(tree);
          const tone = describeAction(action, palette).tone;
          expect(all.filter(node => node.type === "StatusDot").map(node => node.props)).toEqual([{ color: tone, size: 8 }]);
          expect(classify).toHaveBeenCalledExactlyOnceWith(action, palette);
          if (["future.run", "startup.custom"].includes(action)) expect(tone).toBe(palette.textMuted);
          const rows = all.filter(node => node.type === "CompanyActivityRow");
          expect(rows).toHaveLength(1);
          expect(rows[0].props.item).toBe(log);
          expect(rows[0].props.isLast).toBe(true);
          const glass = all.filter(node => node.type === "GlassCard");
          expect(glass).toHaveLength(1);
          expect(glass[0].props).toEqual({ padding: 12, style: { borderColor: palette.glassBorder } });
          expect(all.find(node => node.children.includes(glass[0]))!.props.style).toEqual({ flex: 1, paddingBottom: isLast ? 0 : 10 });
          const views = all.filter(node => node.type === "View");
          expect(tree.props.style).toEqual({ flexDirection: "row", gap: 12, paddingVertical: 0 });
          expect(views.find(node => (node.props.style as Record<string, unknown>).width === 28)!.props.style).toEqual({ width: 28, alignItems: "center", paddingTop: 16 });
          expect(views.filter(node => (node.props.style as Record<string, unknown>).width === 1).map(node => node.props.style)).toEqual(isLast ? [] : [{ flex: 1, width: 1, marginTop: 6, backgroundColor: palette.glassBorder, minHeight: 16 }]);
        }
      }
    }
  });
});

it("gates the team room on an active workspace and the release flag", () => {
  const room = (status: string, rooms = false) =>
    renderDetail(status, { rooms }).nodes.find(n => n.type === "TeamRoom");
  expect(room("ACTIVE")).toBeUndefined();
  expect(room("PAUSED", true)).toBeUndefined();
  expect(room("ACTIVE", true)?.props.company).toBe("company-id");
});
