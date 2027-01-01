import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { getDraftPresentation } from "./presentationLabels";
import { mediaIdOf } from "./keptMedia";
import { canDecideDraft, canSendDraft, draftContent, draftExtras, draftTime, draftTimeKey } from "./draftPresentation";
import { brief, named } from "./exactText";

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
const statuses = ["PENDING", "APPROVED", "PUBLISHED", "REJECTED", "ARCHIVED"] as const;

function elements(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("type" in tree)) return [];
  const node = tree as Node;
  return [node, ...node.children.flatMap(elements)];
}

function renderCard(status: (typeof statuses)[number], options: { companyStatus?: "ACTIVE" | "DRAFT" | "PAUSED" | "ARCHIVED"; content?: unknown; channel?: string | null; draftType?: "EMAIL" | "SOCIAL_POST" | "BLOG_POST" | "AD_COPY" | "VIDEO_SCRIPT"; outboundEmail?: boolean; scheduledAt?: string } = {}) {
  const onDecide = vi.fn();
  const state: { opened?: unknown; leave?: () => void } = {};
  const shown: { current: unknown } = { current: null };
  const alert = vi.fn<(title: string, body: string, buttons: AlertButton[]) => void>();
  const render = runInNewContext(`${compiledCard}\nDraftCard;`, {
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]): Node => ({
      type, props: props ?? {}, children,
    }),
    useTheme: () => ({ colors: {} }),
    useT: () => (key: string) => key,
    getDraftPresentation,
    canDecideDraft,
    // Default: the build's real flag (outbound email hidden, B-06). Tests that
    // cover the re-enabled path opt in explicitly with `outboundEmail: true`.
    canSendDraft: options.outboundEmail === undefined
      ? canSendDraft
      : (d: Parameters<typeof canSendDraft>[0], s: Parameters<typeof canSendDraft>[1]) => canSendDraft(d, s, options.outboundEmail),
    draftContent,
    draftExtras,
    draftTime, draftTimeKey, mediaIdOf,
    formatDate: (at: string) => at,
    brief,
    named,
    useRef: () => shown,
    useEffect: (effect: () => () => void) => { state.leave?.(); state.leave = effect(); },
    useState: (initial: unknown) => [state.opened ?? initial, (next: unknown) => { state.opened = next; }],
    timeAgo: () => "time-label",
    Alert: { alert },
    ...Object.fromEntries(["GlassCard", "View", "Text", "Pill", "StatusDot", "Button", "ReportOutputRow", "ExactText", "KeptMediaBox"].map(name => [name, name])),
  }) as (props: { draft: Record<string, unknown>; companyStatus: string; onDecide: typeof onDecide }) => Node;
  const draft = {
    id: `draft-id-${status.toLowerCase()}`,
    status,
    type: options.draftType ?? "EMAIL",
    title: "Draft title",
    channel: options.channel === undefined ? "blog" : options.channel,
    content: options.content === undefined ? { body: `AI output for ${status}`, hashtags: ["release"] } : options.content,
    createdAt: "2026-09-08T00:00:00Z",
    scheduledAt: options.scheduledAt,
  };
  const again = () => render({ draft, companyStatus: options.companyStatus ?? "ACTIVE", onDecide });
  const tree = again();
  return { tree, nodes: elements(tree), draft, onDecide, alert, leave: () => state.leave!(), again:() => elements(again()) };
}
/** The values the card hands to ExactText, title first. */
const exact = (nodes: Node[]) => nodes.filter(node => node.type === "ExactText").map(node => node.props.text);
const labels = (nodes: Node[]) => nodes.filter(node => node.type === "Button").map(node => node.children[0]);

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
    expect(exact(nodes)).toEqual(["Draft title", `AI output for ${status}`, "release"]);
    expect(nodes.filter(node => node.type === "Text" && node.children.includes("drafts.tags"))).toHaveLength(1);
    expect(onDecide).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it("reports a draft without a pipeline run using the draft ID", () => {
    const { nodes, draft } = renderCard("APPROVED");
    expect(nodes.find(node => node.type === "ReportOutputRow")?.props.target).toBe(`draft:${draft.id}`);
  });

  it.each(statuses)("retains pending-only approval/publish controls for %s when outbound email is enabled", status => {
    const { nodes } = renderCard(status, { outboundEmail: true });
    const buttons = nodes.filter(node => node.type === "Button");
    expect(buttons.map(node => node.children[0])).toEqual(
      status === "PENDING" ? ["drafts.publish", "drafts.approve"] : [],
    );
  });

  it.each(statuses)("hides Send email by default (B-06) and keeps approve-only for %s", status => {
    const { nodes } = renderCard(status);
    const buttons = nodes.filter(node => node.type === "Button");
    expect(buttons.map(node => node.children[0])).toEqual(status === "PENDING" ? ["drafts.approve"] : []);
  });

  it("a pending email draft in this build can only be approved without sending (B-06)", () => {
    const { nodes, onDecide, alert } = renderCard("PENDING", { draftType: "EMAIL", channel: "newsletter" });
    expect(nodes.some(node => node.type === "Button" && node.children.includes("drafts.publish"))).toBe(false);
    const buttons = nodes.filter(node => node.type === "Button");
    expect(buttons).toHaveLength(1);
    (buttons[0]!.props.onPress as () => void)();
    const [title, body, choices] = alert.mock.calls[0]!;
    expect([title, body]).toEqual(["drafts.approveConfirmTitle", "drafts.approveConfirmBody"]);
    expect(choices.some(choice => choice.text === "drafts.publish")).toBe(false);
    choices.find(choice => choice.text === "drafts.approve")?.onPress?.();
    expect(onDecide).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each(["SOCIAL_POST", "BLOG_POST", "AD_COPY", "VIDEO_SCRIPT"] as const)("offers approve-only for %s without external delivery", draftType => {
    const { nodes, onDecide, alert } = renderCard("PENDING", { draftType });
    const buttons = nodes.filter(node => node.type === "Button");
    expect(buttons.map(node => node.children[0])).toEqual(["drafts.approve"]);
    (buttons[0]!.props.onPress as () => void)();
    expect(alert).toHaveBeenCalledTimes(1);
    const choices = alert.mock.calls[0]![2];
    choices.find(choice => choice.text === "drafts.approve")?.onPress?.();
    expect(onDecide).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each([
    { label: "drafts.publish", send: true, title: "drafts.publishConfirmTitle", body: "drafts.publishConfirmBody" },
    { label: "drafts.approve", send: false, title: "drafts.approveConfirmTitle", body: "drafts.approveConfirmBody" },
  ])("keeps $label behind explicit confirmation with send=$send", ({ label, send, title, body }) => {
    const { nodes, onDecide, alert } = renderCard("PENDING", { outboundEmail: true });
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

  it.each(["DRAFT", "PAUSED", "ARCHIVED"] as const)("keeps %s workspace drafts visible without publish controls", companyStatus => {
    const { nodes, draft } = renderCard("PENDING", { companyStatus, content: { body: "Reviewable draft", hashtags: ["#safe"] } });
    expect(exact(nodes)).toContain("Reviewable draft\n#safe");
    expect(nodes.filter(node => node.type === "Button")).toHaveLength(0);
    expect(nodes.some(node => node.type === "Text" && node.children.includes("drafts.actionsUnavailable"))).toBe(true);
    expect(nodes.find(node => node.type === "ReportOutputRow")?.props.target).toBe(`draft:${draft.id}`);
  });

  it.each(["DRAFT", "PAUSED", "ARCHIVED"] as const)("draws a plain tag of a %s workspace as it is stored, without a # of our own", companyStatus => {
    const { nodes } = renderCard("PENDING", { companyStatus, content: { body: "Reviewable draft", hashtags: ["safe"] } });
    expect(exact(nodes)).toEqual(["Draft title", "Reviewable draft", "safe"]);
  });

  it("draws nothing for an empty list of tags", () => {
    const { nodes } = renderCard("PENDING", { content: { body: "Reviewable draft", hashtags: [] } });
    expect(exact(nodes)).toEqual(["Draft title", "Reviewable draft"]);
    expect(nodes.some(node => node.type === "Text" && node.children.includes("drafts.tags"))).toBe(false);
  });

  it.each([["the text", { content: { body: "Another text" } }], ["the title", { title: "Another title" }], ["the version", { updatedAt: "2026-09-08T00:00:01Z" }]])(
    "an open dialog approves nothing once %s changed behind it", (_, change) => {
      const { nodes, draft, again, onDecide, alert } = renderCard("PENDING", { outboundEmail: true });
      for (const button of nodes.filter(node => node.type === "Button")) (button.props.onPress as () => void)();
      const dialogs = alert.mock.calls.map(call => call[2]);
      expect(dialogs).toHaveLength(2);
      Object.assign(draft, change);
      again();
      for (const choices of dialogs) choices.find(choice => choice.style !== "cancel")!.onPress!();
      expect(onDecide).not.toHaveBeenCalled();
      expect(alert.mock.calls.slice(2)).toEqual([["common.error", "drafts.changed"], ["common.error", "drafts.changed"]]);
    });

  it("an open dialog approves after a poll that changed nothing, and nothing once the card is gone", () => {
    const { nodes, again, leave, onDecide, alert } = renderCard("PENDING");
    (nodes.find(node => node.type === "Button")!.props.onPress as () => void)();
    const yes = alert.mock.calls[0]![2].find(choice => choice.style !== "cancel")!.onPress!;
    again();
    yes();
    expect(onDecide).toHaveBeenCalledExactlyOnceWith(false);
    leave();
    yes();
    expect(onDecide).toHaveBeenCalledOnce();
  });

  it.each([["PENDING", "drafts.wishedTime"], ["APPROVED", "drafts.approvedTime"], ["PUBLISHED", "drafts.sentTime"],
    ["REJECTED", "drafts.wishedTime"], ["ARCHIVED", "drafts.wishedTime"]] as const)("writes beside the time of a %s draft what that time is", (status, key) => {
    const at = "2026-10-01T09:00:00Z";
    const lines = renderCard(status, { scheduledAt: at }).nodes.filter(node => node.type === "Text" && node.children.includes(at));
    expect(lines.map(node => node.children)).toEqual([[key, " ", at]]);
  });

  it("renders malformed JSON content and absent channel without a React object child", () => {
    const content = { body: { nested: "not text" }, hashtags: [42] };
    const { nodes } = renderCard("PENDING", { content, channel: null });
    expect(exact(nodes)).toEqual(["Draft title", JSON.stringify(content, null, 2)]);
    expect(renderCard("PENDING", { content: null }).nodes.some(node => node.type === "Text" && node.children.includes("drafts.previewUnavailable"))).toBe(true);
    expect(nodes.some(node => node.type === "Pill" && node.children.includes("drafts.channelUnspecified"))).toBe(true);
    expect(nodes.filter(node => node.type === "Text").flatMap(node => node.children).every(child => typeof child !== "object" || child === null)).toBe(true);
  });

  it.each([["a long body", { body: `${"word ".repeat(200)}END` }], ["many lines", { body: `${"a\n".repeat(20)}END` }],
    ["a long other field", { body: "Short", note: `${"x".repeat(700)}END` }]])("offers approve and publish for %s only once the whole of it was opened", (_, content) => {
    const { nodes, draft, again, onDecide } = renderCard("PENDING", { content, outboundEmail: true });
    expect(labels(nodes)).toEqual(["drafts.showAll"]);
    expect(exact(nodes).some(text => String(text).endsWith("…"))).toBe(true);
    expect(exact(nodes).join("")).not.toContain("END");
    (nodes.find(node => node.type === "Button")!.props.onPress as () => void)();
    const open = again();
    expect(labels(open)).toEqual(["drafts.publish", "drafts.approve"]);
    expect(exact(open)).toContain(content.body);
    expect(exact(open).join("")).toContain("END");
    expect(onDecide).not.toHaveBeenCalled();
    // The draft changed after it was read: it is read again.
    draft.content = { ...content, body: `${content.body}!`, note: "y".repeat(700) };
    expect(labels(again())).toEqual(["drafts.showAll"]);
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
    expect(callback).toContain("(send && !canSendDraft(d, activeCompany?.status))");
    expect(callback).toMatch(/withOfflineFallback\(\(opts\)\s*=>\s*api\.approveDraft\(token, d\.id, send, opts, d\.updatedAt\)/);
    expect(callback).toContain("if (!outcome.ran) return;");
    expect(callback.indexOf("if (!outcome.ran) return;")).toBeLessThan(callback.indexOf("await load();"));
    expect(callback).not.toContain("reportContent");
  });
});
