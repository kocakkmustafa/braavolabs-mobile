import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
vi.mock("react-native", () => ({
  I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
  Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import { getDraftPresentation, getRiskSeverityPresentation, getRiskTypeLabel } from "./presentationLabels";
import { describeAction } from "./theme";
import { getPalette } from "./palette";

const expected = {
  en: ["Published", "Critical", "Unknown"],
  tr: ["Yayımlandı", "Kritik", "Bilinmiyor"],
  "es-419": ["Publicado", "Crítico", "Desconocido"],
  "pt-BR": ["Publicado", "Crítico", "Desconhecido"],
  de: ["Veröffentlicht", "Kritisch", "Unbekannt"],
  fr: ["Publié", "Critique", "Inconnu"],
  ja: ["公開済み", "重大", "不明"],
  ar: ["منشور", "حرج", "غير معروف"],
  it: ["Pubblicato", "Critico", "Sconosciuto"],
  ko: ["게시됨", "심각", "알 수 없음"],
  id: ["Dipublikasikan", "Kritis", "Tidak diketahui"],
  pl: ["Opublikowane", "Krytyczne", "Nieznane"],
  hi: ["प्रकाशित", "गंभीर", "अज्ञात"],
  "zh-Hans": ["已发布", "严重", "未知"],
};

function dictionaries() {
  const source = ts.createSourceFile("i18n.ts", readFileSync(new URL("./i18n.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
  const result: Record<string, Record<string, string>> = {};
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      // Dictionary constants map to locale codes (ES → es-419, PT_BR → pt-BR, ZH_HANS → zh-Hans).
      const constant = declaration.name.getText(source);
      const name = ({ ES: "es-419", PT_BR: "pt-BR", ZH_HANS: "zh-Hans" } as Record<string, string>)[constant] ?? constant.toLowerCase();
      if (!(name in expected) || !declaration.initializer || !ts.isObjectLiteralExpression(declaration.initializer)) continue;
      const entries = declaration.initializer.properties.map(property => {
        if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.name) || !ts.isStringLiteral(property.initializer)) {
          throw new Error(`Nonliteral dictionary entry in ${name}`);
        }
        return [property.name.text, property.initializer.text];
      });
      result[name] = Object.fromEntries(entries);
      expect(Object.keys(result[name]!).length, `${name} duplicate keys`).toBe(entries.length);
    }
  }
  return result;
}

describe("presentation labels and full locale parity", () => {
  it.each(([
    ["en", "Archived", "Steering queued"],
    ["tr", "Arşivlendi", "Yönlendirme sıraya alındı"],
    ["es-419", "Archivado", "Instrucción en cola"],
    ["de", "Archiviert", "Anweisung eingereiht"],
    ["fr", "Archivé", "Instruction mise en attente"],
    ["ar", "مؤرشف", "تمت إضافة التوجيه إلى قائمة الانتظار"],
    ["pt-BR", "Arquivado", "Direcionamento na fila"],
    ["ja", "アーカイブ済み", "指示をキューに追加"],
    ["it", "Archiviato", "Indicazione in coda"],
    ["ko", "보관됨", "방향 지시 대기 중"],
    ["id", "Diarsipkan", "Pengarahan diantrekan"],
    ["pl", "Zarchiwizowane", "Wskazówka w kolejce"],
    ["hi", "आर्काइव किया गया", "दिशा-निर्देश कतार में"],
    ["zh-Hans", "已归档", "引导指令已排队"],
  ] as const).flatMap(([locale, archived, queued]) => [
    { locale, action: "company.archive", verb: archived },
    { locale, action: "run.steer", verb: queued },
  ]))("$locale $action names a historical event without asserting execution", ({ locale, action, verb }) => {
    setLocale(locale, { persist: false });
    for (const mode of ["light", "dark"] as const) {
      const palette = getPalette(mode);
      expect(describeAction(action, palette)).toEqual({ verb, tone: palette.textFaint });
      expect(describeAction("future.action", palette)).toEqual({ verb: "future · action", tone: palette.textMuted });
    }
  });

  it.each(SUPPORTED_LOCALES)("%s resolves every actual presentation key without English/key fallback", locale => {
    const dicts = dictionaries();
    const dictionary = dicts[locale]!;
    expect(dictionary).toBeDefined();
    setLocale(locale, { persist: false });
    expect([t("status.published"), t("status.critical"), t("status.unknown")]).toEqual(expected[locale]);
    const keys = [
      ...["PENDING", "APPROVED", "PUBLISHED", "REJECTED", "ARCHIVED", "future"].map(s => getDraftPresentation(s).labelKey),
      ...["LOW", "MEDIUM", "HIGH", "CRITICAL", "UNKNOWN"].map(s => getRiskSeverityPresentation(s).labelKey),
      ...["governance.hard_stop", "governance.loop_stop", "governance.cost_anomaly_stop", "governance.spam_stop", "governance.brand_violation_stop", "run.failed", "run.stop", "future"].map(getRiskTypeLabel),
      "risks.noDetails",
    ];
    for (const key of keys) {
      expect(dictionary[key], `${locale}.${key}`).toBeTruthy();
      expect(t(key)).toBe(dictionary[key]);
      expect(t(key)).not.toBe(key);
    }
    expect(Object.keys(dictionary).sort()).toEqual(Object.keys(dicts.en!).sort());
    for (const [key, value] of Object.entries(dictionary)) {
      expect(value.trim(), `${locale}.${key} empty`).not.toBe("");
      const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
      expect(placeholders(value), `${locale}.${key} placeholders`).toEqual(placeholders(dicts.en![key]!));
    }
  });

  it("every literal t() key in real app/components exists in the base dictionary", () => {
    const root = fileURLToPath(new URL("../", import.meta.url));
    const dictionary = dictionaries().en!;
    const missing: string[] = [];
    function visitDirectory(directory: string) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = resolve(directory, entry.name);
        if (entry.isDirectory()) visitDirectory(path);
        else if (/\.tsx?$/.test(path) && !path.endsWith(".test.ts")) {
          const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
          function visit(node: ts.Node) {
            if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t" && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
              const key = node.arguments[0].text;
              if (!Object.hasOwn(dictionary, key)) missing.push(`${path}:${key}`);
            }
            ts.forEachChild(node, visit);
          }
          visit(source);
        }
      }
    }
    visitDirectory(resolve(root, "app"));
    visitDirectory(resolve(root, "components"));
    expect(missing).toEqual([]);
  });
});
