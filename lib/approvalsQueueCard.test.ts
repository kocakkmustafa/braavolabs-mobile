import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { screenHarness } from "./approval-handler-harness";

// PR #64 review: the earlier screen tests only read the props the screen hands to a card. These run the
// ApprovalCard function body (the harness does not execute child components by itself) and check which
// controls each card kind really draws, so "Approve on a question" or "no limit on the answer field" fail.
const find = (h: any, fn: (n: any) => boolean) => {
  const walk = (node: any): any => {
    if (!node) return;
    if (Array.isArray(node)) { for (const c of node) { const f = walk(c); if (f) return f; } return; }
    if (typeof node !== "object") return;
    if (fn(node)) return node;
    return walk(node.props?.children);
  };
  return walk(h.tree);
};
const nodes = (node: any, out: any[] = []): any[] => {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) { node.forEach((n) => nodes(n, out)); return out; }
  out.push(node);
  nodes(node.props?.children, out);
  return out;
};
const text = (n: any): string => (typeof n.props?.children === "string" ? n.props.children : "");

async function mountWith(type: string | undefined) {
  const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/approvals.tsx"), "mobile", "queue");
  h.row = { ...h.row, type, description: "Which region should I deploy to?",
    // An escape whose target is not readable is never offered for a yes (lib/approvalReading.test.ts).
    ...(type === "SANDBOX_ESCAPE" ? { details: { dataTransferStructured: { kind: "sandbox_escape", target: "/tmp/x" } } } : {}) };
  await h.mount();
  return h;
}
/** Re-render the screen (resets the hook cursors) and run the card function once. */
function drawCard(h: any) {
  h.render();
  const el = find(h, (n) => n.props?.approval?.id === h.row.id);
  return nodes(el.type(el.props));
}
const buttons = (drawn: any[]) => drawn.filter((n) => typeof n.type === "function" && text(n).startsWith("approvals.") || text(n) === "runDetail.sendAnswer");
const labels = (drawn: any[]) => buttons(drawn).map(text);
const input = (drawn: any[]) => drawn.find((n) => n.type === "TextInput");

describe("ApprovalCard draws the right controls per kind", () => {
  it.each(["SPEND", "HANDOFF", "EXTERNAL_CONTROL", "SANDBOX_ESCAPE", undefined])("%s: Approve and Deny, no text field", async (type) => {
    const drawn = drawCard(await mountWith(type));
    expect(labels(drawn)).toEqual(expect.arrayContaining(["approvals.approve", "approvals.deny"]));
    expect(labels(drawn)).not.toContain("approvals.openDetails");
    expect(labels(drawn)).not.toContain("runDetail.sendAnswer");
    expect(input(drawn)).toBeUndefined();
  });

  it("a sandbox escape without a readable target: no Approve, Deny stays", async () => {
    for (const target of [undefined, "", 7]) {
      const h = await mountWith("SANDBOX_ESCAPE");
      h.row.details = { dataTransferStructured: { kind: "sandbox_escape", target } };
      expect(labels(drawCard(h))).not.toContain("approvals.approve");
      expect(labels(drawCard(h))).toContain("approvals.deny");
    }
  });

  it("draws the reason, the title and the body as exact text: own direction per line, foreign signs marked", async () => {
    const h = await mountWith("HANDOFF");
    h.row.artifact = { title: "(1)", body: "{\n(2)\u202e\n}", kind: "message" };
    const exact = drawCard(h).filter((n) => typeof n.type === "function" && typeof n.props?.text === "string").map((n) => n.props.text);
    expect(exact).toEqual(["Which region should I deploy to?", "(1)", "{\n(2)\u202e\n}"]);
  });

  it("INPUT: a text field and Send answer + Open details; no Approve, no Deny", async () => {
    const drawn = drawCard(await mountWith("INPUT"));
    expect(input(drawn)).toBeDefined();
    expect(labels(drawn)).toEqual(expect.arrayContaining(["runDetail.sendAnswer", "approvals.openDetails"]));
    expect(labels(drawn)).not.toContain("approvals.approve");
    expect(labels(drawn)).not.toContain("approvals.deny");
  });

  it.each(["FUTURE_KIND", "input", " INPUT"])("unknown type %j: only Open details", async (type) => {
    const drawn = drawCard(await mountWith(type));
    expect(labels(drawn)).toEqual(["approvals.openDetails"]);
    expect(input(drawn)).toBeUndefined();
  });

  it.each(["PLAN", "SPEC"])("%s preview is off by default and has no decision fallback", async type => {
    const h = await mountWith(type);
    h.row.artifact = { body: "unverified fallback", kind: "message" };
    expect(labels(drawCard(h))).toEqual(["approvals.openDetails"]);
    h.artifactPreview = true;
    const drawn = drawCard(h);
    expect(drawn.some(n => n.props?.card?.id === h.row.id)).toBe(true);
    expect(labels(drawn)).toEqual(["approvals.openDetails"]);
    expect(drawn.map(text)).not.toContain("unverified fallback");
    expect(h.postCount()).toBe(0);
  });

  it("history cards (no actions) draw no control at all", async () => {
    const h = await mountWith("SPEND");
    // the history list renders the same card with showActions={false}; call it directly
    const el = find(h, (n) => n.props?.approval?.id === h.row.id);
    const drawn = nodes(el.type({ ...el.props, showActions: false }));
    expect(labels(drawn)).toEqual([]);
    expect(input(drawn)).toBeUndefined();
  });
});

describe("the answer field", () => {
  it("is capped at the server limit and starts with Send answer disabled", async () => {
    const drawn = drawCard(await mountWith("INPUT"));
    expect(input(drawn).props.maxLength).toBe(4000);
    expect(buttons(drawn).find((b) => text(b) === "runDetail.sendAnswer").props.disabled).toBe(true);
  });

  it("typing enables Send answer, and Send answer hands the typed text to the screen", async () => {
    const h = await mountWith("INPUT");
    input(drawCard(h)).props.onChangeText("eu-west-1");
    const drawn = drawCard(h);
    const send = buttons(drawn).find((b) => text(b) === "runDetail.sendAnswer");
    expect(send.props.disabled).toBe(false);
    h.calls = [];
    send.props.onPress();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(h.calls.filter((c: any[]) => c[0] === "post")[0]?.slice(3, 5)).toEqual(["APPROVED", "eu-west-1"]);
  });

  it("whitespace alone keeps Send answer disabled", async () => {
    const h = await mountWith("INPUT");
    input(drawCard(h)).props.onChangeText("   ");
    expect(buttons(drawCard(h)).find((b) => text(b) === "runDetail.sendAnswer").props.disabled).toBe(true);
  });

  it("shows the used/limit counter near the limit and nothing before", async () => {
    const h = await mountWith("INPUT");
    input(drawCard(h)).props.onChangeText("short");
    expect(nodes(drawCard(h)).some((n) => /^\d+\/4000$/.test(text(n)))).toBe(false);
    input(drawCard(h)).props.onChangeText("a".repeat(3700));
    expect(nodes(drawCard(h)).some((n) => text(n) === "3700/4000")).toBe(true);
  });
});

describe("approvals screen keyboard handling (same as the run screen)", () => {
  it("lifts the content above the keyboard and keeps taps working while it is open", async () => {
    const h = await mountWith("INPUT");
    expect(h.tree.type).toBe("KeyboardAvoidingView");
    const scroll = find(h, (n) => n.type === "ScrollView" && n.props?.refreshControl);
    expect(scroll.props.keyboardShouldPersistTaps).toBe("handled");
  });
});
