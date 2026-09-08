import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { getDraftPresentation } from "./presentationLabels";

const text = readFileSync(new URL("../app/drafts/index.tsx", import.meta.url), "utf8");
const source = ts.createSourceFile("drafts.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const card = source.statements.find(
  (node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "DraftCard",
);
if (!card) throw new Error("DraftCard source function is missing");

// Like the existing source-wiring tests, this stays in the Node-only tier.
// Execute the actual card's conditional JSX and handlers, but never load RN,
// mount the shared report modal, contact an API, or claim native UI coverage.
const compiledCard = ts.transpileModule(card.getText(source), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element" },
}).outputText;

type Node = { type: string; props: Record<string, unknown>; children: unknown[] };
type AlertButton = { text: string; style?: string; onPress?: () => void };
const statuses = ["DRAFT", "APPROVED", "PUBLISHED", "REJECTED"] as const;

function elements(tree: unknown): Node[] {
  if (!tree || typeof tree !== "object" || !("type" in tree)) return [];
  const node = tree as Node;
  return [node, ...node.children.flatMap(elements)];
}

function renderCard(status: (typeof statuses)[number], pipelineRunId: string | null = "unrelated-run-id") {
  const onDecide = vi.fn();
  const alert = vi.fn<(title: string, body: string, buttons: AlertButton[]) => void>();
  const render = runInNewContext(`${compiledCard}\nDraftCard;`, {
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({
      type, props: props ?? {}, children,
    }),
    useTheme: () => ({ colors: {} }),
    useT: () => (key: string) => key,
    getDraftPresentation,
    timeAgo: () => "time-label",
    Alert: { alert },
    ...Object.fromEntries(["GlassCard", "View", "Text", "Pill", "StatusDot", "Button", "ReportOutputRow"].map(name => [name, name])),
  }) as (props: { draft: Record<string, unknown>; onDecide: typeof onDecide }) => Node;
  const draft = {
    id: `draft-id-${status.toLowerCase()}`,
    status,
    title: "Draft title",
    channel: "blog",
    content: `AI output for ${status}`,
    pipelineRunId,
    createdAt: "2026-09-08T00:00:00Z",
  };
  const tree = render({ draft, onDecide });
  return { tree, nodes: elements(tree), draft, onDecide, alert };
}

describe("draft output reporting source contract", () => {
  it("imports the existing shared reporting component", () => {
    const reportImport = source.statements.find(node => ts.isImportDeclaration(node)
      && ts.isStringLiteral(node.moduleSpecifier)
      && node.moduleSpecifier.text === "../../components/ReportOutput");
    expect(reportImport).toBeDefined();
    expect(reportImport!.getText(source)).toMatch(/\bReportOutputRow\b/);
  });

  it.each(statuses)("keeps %s output reportable with its draft identity outside pending actions", status => {
    const { tree, nodes, draft, onDecide, alert } = renderCard(status);
    const report = nodes.filter(node => node.type === "ReportOutputRow");
    expect(report).toHaveLength(1);
    expect(report[0].props).toEqual({ target: `draft:${draft.id}` });
    // A direct card child cannot be hidden inside the pending-only action row.
    expect(tree.children).toContain(report[0]);
    expect(nodes.some(node => node.type === "Text" && node.children.includes(draft.content))).toBe(true);
    expect(onDecide).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it("reports a draft without a pipeline run using the draft ID", () => {
    const { nodes, draft } = renderCard("APPROVED", null);
    expect(nodes.find(node => node.type === "ReportOutputRow")?.props.target).toBe(`draft:${draft.id}`);
  });

  it.each(statuses)("retains pending-only approval/publish controls for %s", status => {
    const { nodes } = renderCard(status);
    const buttons = nodes.filter(node => node.type === "Button");
    expect(buttons.map(node => node.children[0])).toEqual(
      status === "DRAFT" ? ["drafts.publish", "drafts.approve"] : [],
    );
  });

  it.each([
    { label: "drafts.publish", send: true, title: "drafts.publishConfirmTitle", body: "drafts.publishConfirmBody" },
    { label: "drafts.approve", send: false, title: "drafts.approveConfirmTitle", body: "drafts.approveConfirmBody" },
  ])("keeps $label behind explicit confirmation with send=$send", ({ label, send, title, body }) => {
    const { nodes, onDecide, alert } = renderCard("DRAFT");
    const button = nodes.find(node => node.type === "Button" && node.children.includes(label));
    expect(button).toBeDefined();
    (button!.props.onPress as () => void)();
    expect(onDecide).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    const [actualTitle, actualBody, choices] = alert.mock.calls[0];
    expect([actualTitle, actualBody]).toEqual([title, body]);
    const cancel = choices.find(choice => choice.style === "cancel");
    expect(cancel?.text).toBe("common.cancel");
    cancel?.onPress?.();
    expect(onDecide).not.toHaveBeenCalled();
    choices.find(choice => choice.text === label)?.onPress?.();
    expect(onDecide).toHaveBeenCalledExactlyOnceWith(send);
  });

  it("keeps the existing approval API inside offline fallback and its ran guard", () => {
    const callbacks: ts.JsxAttribute[] = [];
    function visit(node: ts.Node) {
      if (ts.isJsxAttribute(node) && node.name.getText(source) === "onDecide") callbacks.push(node);
      ts.forEachChild(node, visit);
    }
    visit(source);
    expect(callbacks).toHaveLength(1);
    const callback = callbacks[0].getText(source);
    expect(callback).toContain("if (!token) return;");
    expect(callback).toMatch(/withOfflineFallback\(\(opts\)\s*=>\s*api\.approveDraft\(token, d\.id, send, opts\)/);
    expect(callback).toContain("if (!outcome.ran) return;");
    expect(callback.indexOf("if (!outcome.ran) return;")).toBeLessThan(callback.indexOf("await load();"));
    expect(callback).not.toContain("reportContent");
  });
});
