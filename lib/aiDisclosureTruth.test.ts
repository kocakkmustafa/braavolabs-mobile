import { readFileSync } from "node:fs";
import { URL } from "node:url";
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

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const consentSource = read("../components/AIConsentSheet.tsx");

function providerNames(): string[] {
  const source = ts.createSourceFile("AIConsentSheet.tsx", consentSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (declaration.name.getText(source) === "AI_PROVIDERS" && declaration.initializer && ts.isStringLiteral(declaration.initializer)) {
        return declaration.initializer.text.split(", ");
      }
    }
  }
  throw new Error("AI provider disclosure must remain a static auditable string");
}

describe("AI third-party disclosure", () => {
  it("covers each cloud provider supported by the current server contract on both consent surfaces", () => {
    expect(providerNames()).toEqual([
      "Anthropic", "OpenAI", "Google", "Mistral", "Groq", "OpenRouter", "DeepSeek",
      "Kimi (Moonshot)", "Qwen (Alibaba)", "Cerebras", "Zhipu (Z.ai)",
    ]);
    expect(consentSource).toContain("{AI_PROVIDERS}");
    expect(read("../app/settings/ai-data.tsx")).toContain("{AI_PROVIDERS}");
  });

  it.each([
    ["en", /remote/i, /operator/i],
    ["tr", /uzak/i, /işleten/i],
    ["es-419", /remot/i, /operador/i],
    ["pt-BR", /remot/i, /operador/i],
    ["de", /remote/i, /Betreiber/i],
    ["fr", /distant/i, /opérateur/i],
    ["ja", /リモート/, /運営者/],
    ["ar", /بعيدة/, /المشغِّلة/],
    ["it", /remot/i, /gestore/i],
    ["ko", /원격/, /운영자/],
    ["id", /jarak jauh/i, /operator/i],
    ["pl", /zdaln/i, /operator/i],
    ["hi", /रिमोट/, /संचालक/],
    ["zh-Hans", /远程/, /运营方/],
  ] as const)("%s explains remote custom endpoint data sharing", (locale, remote, operator) => {
    expect(SUPPORTED_LOCALES).toContain(locale);
    setLocale(locale, { persist: false });
    const disclosure = t("consent.selfHostedNote");
    expect(disclosure).toMatch(remote);
    expect(disclosure).toMatch(operator);
    expect(disclosure).not.toBe("consent.selfHostedNote");
  });
});
