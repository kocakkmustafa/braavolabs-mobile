import { beforeEach, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { screenHarness } from "./approval-handler-harness";

type H = ReturnType<typeof screenHarness>;
const tick = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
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
const byTestId = (h: any, id: string) => find(h, (n) => n.props?.testID === id);
const byName = (h: any, name: string) => find(h, (n) => typeof n.type === "function" && n.type.name === name);

const hist = (id: string, status: string) => ({ id, runId: "r1", status, description: "d-" + id, amountUsd: null, createdAt: "2026-11-10T00:00:00Z", metadata: {}, artifact: null });

describe("mobile approvals screen (actual source)", () => {
  let h: H;
  beforeEach(async () => {
    h = screenHarness(resolve(process.cwd(), "app/(tabs)/approvals.tsx"), "mobile", "queue");
    await h.mount();
  });

  it("switching bucket loads that bucket immediately (not on the next poll)", async () => {
    h.calls = [];
    const tabs = find(h, (n) => Array.isArray(n.props?.options) && typeof n.props?.onChange === "function");
    tabs.props.onChange("done");
    h.render(); // effect deps changed: effect fires without any poll tick
    await tick();
    expect(h.calls).toContainEqual(["runs", "done", null]);
    expect(h.polls).toHaveLength(1);
  });

  it("history: APPROVED and REJECTED items are listed from the flat list", async () => {
    h.history = { APPROVED: [hist("a1", "APPROVED")], REJECTED: [hist("x1", "REJECTED")] };
    byTestId(h, "history-toggle").props.onPress();
    h.render(); await tick(); h.render();
    expect(h.calls).toContainEqual(["history", "APPROVED", null]);
    expect(h.states.some((s: any) => s?.status === "ready" && s.data?.[0]?.id === "a1")).toBe(true);
    byTestId(h, "history-filter-REJECTED").props.onPress();
    h.render(); await tick(); h.render();
    expect(h.calls).toContainEqual(["history", "REJECTED", null]);
    expect(h.calls).not.toContainEqual(["history", "EXPIRED", null]);
    expect(h.states.some((s: any) => s?.status === "ready" && s.data?.[0]?.id === "x1")).toBe(true);
  });

  const rejected = async () => {
    h.expiryHistory = true;
    byTestId(h, "history-toggle").props.onPress();
    h.render(); await tick(); h.render();
    byTestId(h, "history-filter-REJECTED").props.onPress();
    h.render(); await tick(); h.render();
  };

  it("merges explicit expiry once, retains ordinary rejections and drops history on owner change", async () => {
    h.history = { REJECTED: [hist("r", "REJECTED"), hist("x", "REJECTED")], EXPIRED: [hist("x", "EXPIRED"), hist("x", "EXPIRED")] };
    await rejected();
    expect(h.calls).toContainEqual(["history", "EXPIRED", null]);
    const page = h.states.find((s: any) => s?.data?.[0]?.id === "r");
    expect(page.data.map((a: any) => a.status)).toEqual(["REJECTED", "EXPIRED"]);
    expect(find(h, (n: any) => n.props?.approval?.id === "x").props.showActions).toBe(false);
    h.session.generation++;
    h.render();
    expect(find(h, (n: any) => n.props?.approval?.id === "x")).toBeUndefined();
  });

  it.each(["EXPIRED", "REJECTED"])("continues only the remaining %s cursor and keeps expiry across pages", async remaining => {
    const requests: string[] = [];
    h.api.listApprovalsPage = async (_: string, status: string, cursor: string | null) => {
      requests.push(status + ":" + cursor);
      if (status === "APPROVED") return { approvals: [], nextCursor: null };
      return {
        approvals: [hist("x", status)],
        nextCursor: status === remaining && !cursor ? "more" : null,
      };
    };
    await rejected();
    h.loadMore();
    await tick(); h.render();
    expect(requests).toEqual(["APPROVED:null", "REJECTED:null", "EXPIRED:null", remaining + ":more"]);
    const page = h.states.find((s: any) => s?.data?.[0]?.id === "x");
    expect(page.data).toEqual([hist("x", "EXPIRED")]);
    expect(page.cursor).toBeNull();
  });

  it.each(["filter", "page", "close", "bucket", "blur", "account"])("retires old history pagination on %s", async reason => {
    const calls: string[] = [];
    h.api.listApprovalsPage = async (_: string, status: string, cursor: string | null) => {
      calls.push(status);
      return { approvals: [hist(cursor ?? "first", status)], nextCursor: cursor ? null : "next" };
    };
    await rejected();
    const more = find(h, (n: any) => n.props?.children === "inbox.loadMore").props.onPress;
    if (reason === "filter") byTestId(h, "history-filter-APPROVED").props.onPress();
    if (reason === "page") more();
    if (reason === "close") byTestId(h, "history-toggle").props.onPress();
    if (reason === "bucket") find(h, (n: any) => Array.isArray(n.props?.options)).props.onChange("done");
    if (reason === "blur") h.blur();
    if (reason === "account") h.session.generation++;
    await tick(); h.render();
    const count = calls.length;
    more(); await tick(); h.render();
    expect(calls).toHaveLength(count);
  });

  it.each([401, 403])("clears cached history after paging denial %i", async status => {
    h.api.listApprovalsPage = async (_: string, kind: string, cursor: string | null) => {
      if (cursor) throw { status };
      return { approvals: [hist("first", kind)], nextCursor: "next" };
    };
    await rejected();
    expect(find(h, (n: any) => n.props?.approval?.id === "first")).toBeDefined();
    h.loadMore(); await tick(); h.render();
    expect(find(h, (n: any) => n.props?.approval?.id === "first")).toBeUndefined();
  });

  it("does not combine records for different runs", async () => {
    h.history = { REJECTED: [hist("x", "REJECTED")], EXPIRED: [{ ...hist("x", "EXPIRED"), runId: "r2" }] };
    await rejected();
    expect(h.states.some((s: any) => s?.status === "error")).toBe(true);
  });

  it("does not label a conflicting expiry response as a rejection", async () => {
    h.history = { REJECTED: [hist("x", "REJECTED")], EXPIRED: [hist("x", "PENDING")] };
    await rejected();
    expect(h.states.some((s: any) => s?.status === "error")).toBe(true);
    expect(find(h, (n: any) => n.props?.approval?.id === "x")).toBeUndefined();
  });

  it("history: a failing request shows the error card, never the empty state", async () => {
    h.historyFail = true;
    byTestId(h, "history-toggle").props.onPress();
    h.render(); await tick(); h.render();
    const errors: string[] = []; const walkAll = (node: any) => {
      if (Array.isArray(node)) return node.forEach(walkAll);
      if (!node || typeof node !== "object") return;
      if (typeof node.type === "function") errors.push(node.type.name);
      walkAll(node.props?.children);
    };
    walkAll(h.tree);
    expect(errors).toContain("ConnErrorCard");
    expect(byName(h, "EmptyState")).toBeUndefined();
  });

  it("history: only a genuinely empty response shows the empty state", async () => {
    h.history = { APPROVED: [] };
    byTestId(h, "history-toggle").props.onPress();
    h.render(); await tick(); h.render();
    expect(h.states.some((s: any) => s?.status === "ready" && Array.isArray(s.data) && s.data.length === 0 && s.cursor === null)).toBe(true);
  });
});

describe("MOB-08 observed jobs", () => {
  const stuck = { id: "r", bucket: "stuck", status: "RUNNING", state: "RUNNING" };
  async function inbox(page: any, enabled = true) {
    const h = screenHarness(resolve(process.cwd(), "app/(tabs)/approvals.tsx"), "mobile", "queue");
    h.observations = enabled;
    h.api.inboxRuns = async (_: string, bucket: string) => {
      h.calls.push(["read", bucket]);
      return bucket === "stuck" ? page : { runs: [], nextCursor: null };
    };
    await h.mount();
    return h;
  }

  it("keeps the extra read off by default", async () => {
    const h = await inbox(null, false);
    await h.polls[0]();
    expect(h.calls).not.toContainEqual(["read", "stuck"]);
    expect(byTestId(h, "observed-stuck")).toBeUndefined();
  });

  it("keeps stuck jobs separate from decisions without predicting failure", async () => {
    const h = await inbox({ runs: [stuck], nextCursor: null });
    expect(byTestId(h, "observed-stuck").props.accessibilityLabel).toContain("1");
    expect(h.card()).toBeDefined();
    byTestId(h, "observed-stuck").props.onPress();
    h.render(); await tick(); h.render();
    expect(byName(h, "RunCard").props.outcome).toBeUndefined();
    expect(h.postCount()).toBe(0);
  });

  it.each([{ runs: [stuck], nextCursor: "next" }, { runs: [stuck, stuck], nextCursor: null },
    { runs: [{ ...stuck, bucket: null }], nextCursor: null }, { runs: [stuck] }])("does not invent totals %#", async page => {
    const h = await inbox(page);
    expect(byTestId(h, "observed-stuck")).toBeUndefined();
  });

  it.each(["account", "blur", "error"])("retires a previous count on %s", async cause => {
    const h = await inbox({ runs: [stuck], nextCursor: null });
    expect(byTestId(h, "observed-stuck")).toBeDefined();
    if (cause === "account") h.session.generation++;
    if (cause === "blur") h.blur();
    if (cause === "error") {
      h.api.inboxRuns = async () => { throw Error("offline"); };
      await h.polls[0]();
    }
    h.render();
    expect(byTestId(h, "observed-stuck")).toBeUndefined();
  });

  it.each(["COMPLETED", "CANCELLED"])("separates %s from a decision and refuses a different receipt", async state => {
    const h = await inbox(null);
    h.api.inboxRuns = async () => ({ runs: [{ ...stuck, bucket: "done", state, status: state }], nextCursor: null });
    h.api.runReceipt = async () => ({ runId: "other", tenantId: h.session.tenantId, outcome: state });
    h.bucket("done"); h.render(); await tick(); h.render();
    expect(byName(h, "RunCard").props.outcome).toBe("inbox.state." + state);
    byName(h, "RunCard").props.onReceipt(); await tick(); h.render();
    expect(byName(h, "RunCard").props.receipt.status).toBe("error");
    h.session.generation++; h.render();
    expect(byName(h, "RunCard")).toBeUndefined();
  });

  it.each([undefined, "wrong", "synthetic-tenant"])("binds the receipt to the current tenant %s", async tenantId => {
    const h = await inbox({ runs: [stuck], nextCursor: null });
    h.api.runReceipt = async () => ({ runId: "r", tenantId, outcome: "FAILED" });
    h.bucket("stuck"); h.render(); await tick(); h.render();
    byName(h, "RunCard").props.onReceipt(); await tick(); h.render();
    expect(byName(h, "RunCard").props.receipt.status).toBe(tenantId === h.session.tenantId ? "ready" : "error");
  });

  it.each(["FAILED", "PAUSED", "unknown"])("labels only an explicit terminal state %s", async state => {
    const h = await inbox({ runs: [{ ...stuck, state, status: state }], nextCursor: null });
    h.bucket("stuck"); h.render(); await tick(); h.render();
    expect(byName(h, "RunCard").props.outcome).toBe(state === "FAILED" ? "inbox.state.FAILED" : undefined);
  });
});
