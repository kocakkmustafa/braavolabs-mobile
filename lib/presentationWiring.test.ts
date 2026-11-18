import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it } from "vitest";
import ts from "typescript";

function screenFunction(path: string, name: string) {
  const text = readFileSync(new URL(path, import.meta.url), "utf8");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declaration = source.statements.find(
    (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name,
  );
  expect(declaration, `${path} still has ${name}`).toBeDefined();
  return { text, body: declaration!.getText(source) };
}

describe("real screen presentation wiring", () => {
  it("DraftCard uses translated semantic status, not raw enums or success for every non-draft", () => {
    const { text, body } = screenFunction("../app/drafts/index.tsx", "DraftCard");
    expect(text).toMatch(/import\s*\{[^}]*getDraftPresentation[^}]*\}\s*from\s*["'].*presentationLabels["']/);
    expect(body).toContain("getDraftPresentation(draft.status)");
    expect(body).toContain("status={presentation.dotStatus}");
    expect(body).toContain("t(presentation.labelKey)");
    expect(body).not.toContain("draft.status.toLowerCase()");
    expect(body).not.toMatch(/status=\{draft.status\s*===/);
  });

  it("RiskCard labels actual severity and known type without asserting a stop from severity", () => {
    const { text, body } = screenFunction("../app/risks/index.tsx", "RiskCard");
    expect(text).toMatch(/import\s*\{[^}]*getRiskSeverityPresentation[^}]*getRiskTypeLabel[^}]*\}\s*from\s*["'].*presentationLabels["']/);
    expect(body).toContain("getRiskSeverityPresentation(risk.severity)");
    expect(body).toContain("t(presentation.labelKey)");
    expect(body).toContain("t(getRiskTypeLabel(risk.type))");
    expect(body).not.toMatch(/\{risk\.type\}/);
    expect(body).not.toMatch(/risks\.sev(HardStop|CostStop|BrandCheck)/);
  });

  it("ActiveRunRow contains no invented step progress and keeps actual status and start time", () => {
    const { body } = screenFunction("../app/(tabs)/index.tsx", "ActiveRunRow");
    expect(body).not.toMatch(/stepCount|completedSteps|run\.toolCalls|Array\.from/);
    expect(body).toContain('<StatusDot status="running"');
    expect(body).toContain("timeAgo(run.startedAt)");
    expect(body).toContain("currency(run.costUsd, 2)");
    expect(body).not.toContain("currency(run.costUsd ?? 0");
  });
});
