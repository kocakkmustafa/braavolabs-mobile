import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { screenHarness } from "./approval-handler-harness";

// BRA-241 PR-2 on the actual approvals screen source. `h.decisionQueueV2` switches the build constant
// (the harness serves it in place of lib/decisionQueueConfig.ts).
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
const future = new Date(Date.now() + 4 * 3600_000).toISOString();
const past = new Date(Date.now() - 3600_000).toISOString();

async function mountWith(type: string, expiresAt: string | null, extra: Record<string, unknown> = {}) {
  const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/approvals.tsx"), "mobile", "queue");
  h.row = { ...h.row, type, expiresAt };
  Object.assign(h, extra);
  await h.mount();
  return h;
}
const conflict = (message: string) => Object.assign(new Error(message), { status: 409 });

describe("flag OFF (shipped build): the screen is the PR-1 screen", () => {
  it("an expired row shows no expiry state and keeps its handlers", async () => {
    const h = await mountWith("SPEND", past);
    expect(card(h).props.expiry).toEqual({ kind: "none" });
    expect(typeof card(h).props.onDecide).toBe("function");
  });

  it("a 409 still shows the server text as before", async () => {
    const h = await mountWith("SPEND", future, { reject: conflict("Approval expired") });
    await h.decide("APPROVED");
    await tick();
    expect(h.text()).toContain("Approval expired");
    expect(h.text()).not.toContain("approvals.err.expired");
  });
});

describe("flag ON", () => {
  it("an active approval carries its expiry and stays decidable", async () => {
    const h = await mountWith("SPEND", future, { decisionQueueV2: true });
    expect(card(h).props.expiry).toEqual({ kind: "active", expiresAt: future });
    expect(typeof card(h).props.onDecide).toBe("function");
  });

  it("an expired approval is marked, cannot be decided and never posts", async () => {
    const h = await mountWith("SPEND", past, { decisionQueueV2: true });
    expect(card(h).props.expiry).toEqual({ kind: "expired" });
    expect(card(h).props.onDecide).toBeUndefined();
    await tick();
    expect(h.postCount()).toBe(0);
  });

  it("an expired question cannot be answered", async () => {
    const h = await mountWith("INPUT", past, { decisionQueueV2: true });
    expect(card(h).props.onAnswer).toBeUndefined();
  });

  it("an expired card can still open the run", async () => {
    const h = await mountWith("SPEND", past, { decisionQueueV2: true });
    card(h).props.onOpen();
    expect(h.calls).toContainEqual(["push", "/runs/synthetic-run"]);
  });

  it.each([
    ["Approval expired", "approvals.err.expired"],
    ["Approval already decided", "approvals.err.decided"],
    ["Approval was just decided by another admin", "approvals.err.decided"],
    ["Approval was closed by the system (the run was stopped or the approval expired)", "approvals.err.closed"],
    ["Run was stopped; the takeover was not started", "approvals.err.runStopped"],
  ])("409 %j shows %s and refreshes the list", async (message, key) => {
    const h = await mountWith("SPEND", future, { decisionQueueV2: true, reject: conflict(message) });
    await h.decide("APPROVED");
    await tick();
    expect(h.text()).toContain(key);
    expect(h.text()).not.toContain(message);
    expect(h.calls.some((c: any[]) => c[0] === "runs")).toBe(true);
  });

  it("an unknown error still shows its own text", async () => {
    const h = await mountWith("SPEND", future, { decisionQueueV2: true, reject: Object.assign(new Error("Boom"), { status: 500 }) });
    await h.decide("APPROVED");
    await tick();
    expect(h.text()).toContain("Boom");
  });
});
