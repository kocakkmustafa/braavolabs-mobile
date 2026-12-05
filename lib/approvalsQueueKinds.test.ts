import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { screenHarness } from "./approval-handler-harness";

// BRA-241 PR-1 on the actual approvals screen source (same harness as approvals-screen.test.ts).
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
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
const card = (h: any) => find(h, (n) => n.props?.approval?.id === h.row.id);

async function mountWith(type: string | undefined, extra: Record<string, unknown> = {}) {
  const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/approvals.tsx"), "mobile", "queue");
  h.row = { ...h.row, type, description: "Which region should I deploy to?" };
  Object.assign(h, extra);
  await h.mount();
  return h;
}

describe("approvals screen: card kind per approval type", () => {
  it.each([
    ["INPUT", "answer"], ["SPEND", "decide"], ["HANDOFF", "decide"], ["EXTERNAL_CONTROL", "decide"],
    ["SANDBOX_ESCAPE", "decide"], [undefined, "decide"], ["FUTURE_KIND", "open"],
  ] as const)("type %s renders a %s card", async (type, kind) => {
    const h = await mountWith(type);
    expect(card(h).props.kind).toBe(kind);
  });
});

describe("approvals screen: handlers per kind (review M3)", () => {
  it("a question gets onAnswer but no onDecide; a decide card the reverse; both can open the run", async () => {
    const q = await mountWith("INPUT");
    expect(card(q).props.onDecide).toBeUndefined();
    expect(typeof card(q).props.onAnswer).toBe("function");
    expect(typeof card(q).props.onOpen).toBe("function");
    const s = await mountWith("SPEND");
    expect(typeof card(s).props.onDecide).toBe("function");
    expect(s && card(s).props.onAnswer).toBeUndefined();
  });
});

describe("approvals screen: answering an agent question", () => {
  it("sends APPROVED with the trimmed answer as the note, once, and removes the card", async () => {
    const h = await mountWith("INPUT");
    card(h).props.onAnswer("  eu-west-1  ");
    await tick();
    const posts = h.calls.filter((c: any[]) => c[0] === "post");
    expect(posts).toHaveLength(1);
    expect(posts[0].slice(1, 5)).toEqual(["synthetic-token", "synthetic-approval", "APPROVED", "eu-west-1"]);
    h.render();
    expect(h.rows()).toHaveLength(0);
    expect(h.feedback).toContain("success");
  });

  it("an empty answer posts nothing", async () => {
    const h = await mountWith("INPUT");
    card(h).props.onAnswer("   ");
    await tick();
    expect(h.postCount()).toBe(0);
  });

  it("without AI consent it opens the consent sheet and posts nothing (Apple 5.1.2(i), same as the run screen)", async () => {
    const h = await mountWith("INPUT", { aiConsentAt: null });
    card(h).props.onAnswer("eu-west-1");
    await tick();
    expect(h.postCount()).toBe(0);
    expect(h.calls).toContainEqual(["consent", true]);
  });

  it("a double tap submits once", async () => {
    const h = await mountWith("INPUT");
    card(h).props.onAnswer("eu-west-1");
    card(h).props.onAnswer("eu-west-1");
    await tick();
    expect(h.postCount()).toBe(1);
  });

  it("an answer on a non-question card is ignored", async () => {
    const h = await mountWith("SPEND");
    expect(card(h).props.onAnswer).toBeUndefined();
    await tick();
    expect(h.postCount()).toBe(0);
  });

  it("a server error keeps the card and tells the user", async () => {
    const h = await mountWith("INPUT", { reject: Object.assign(new Error("Approval already decided"), { status: 409 }) });
    card(h).props.onAnswer("eu-west-1");
    await tick();
    expect(h.alerts.length).toBeGreaterThan(0);
    expect(h.feedback).toContain("error");
  });
});

describe("approvals screen: cards that cannot be decided here", () => {
  it("an unknown type has no decision handler and never posts", async () => {
    const h = await mountWith("FUTURE_KIND");
    const props = card(h).props;
    props.onDecide?.("APPROVED");
    props.onAnswer?.("yes");
    await tick();
    expect(h.postCount()).toBe(0);
    expect(h.alerts).toHaveLength(0);
  });

  it("open details goes to the run", async () => {
    const h = await mountWith("INPUT");
    card(h).props.onOpen();
    expect(h.calls).toContainEqual(["push", "/runs/synthetic-run"]);
  });

  it("the old Approve/Deny path still works for a spend card", async () => {
    const h = await mountWith("SPEND");
    await h.decide("APPROVED");
    await tick();
    const posts = h.calls.filter((c: any[]) => c[0] === "post");
    expect(posts).toHaveLength(1);
    expect(posts[0].slice(1, 4)).toEqual(["synthetic-token", "synthetic-approval", "APPROVED"]);
    expect(posts[0][4]).toBeUndefined();
  });
});
