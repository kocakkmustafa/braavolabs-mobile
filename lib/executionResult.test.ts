import receipts from "./auditReceipt.fixture.json";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { compareExecution, EXECUTION_TOOL, parseExecutionInput, readExecutionResult, type BoundEffect } from "./executionResult";
import { EXECUTION_COPY_FOR_TESTS, executionCopy } from "./executionResultCopy";
import { forgetAllDecisions, lookUpDecision, settledByEarlier, submitDecision, visitDecision, type DecisionView } from "./approvalDecisionFlow";
import { submitReview } from "./pairedDecision";
import { readPairedChange } from "./pairedReview";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));

// Synthetic values only.
const actionId = "e189dfc2-da00-4475-ba9f-34776bcc77e4";
const approvalRunId = "run_approval_1";
const effect = {
  effectId: "1111abcd-1111-4111-8111-111111111111", effectHash: "a".repeat(64),
  assignmentId: "22222222-2222-4222-8222-222222222222", computerId: "33333333-3333-8333-a333-333333333333",
  runId: "run_exec_1", stepId: "step_1", attemptMs: Date.parse("2026-12-21T00:00:00.000Z"),
  sessionId: "44444444-4444-4444-8444-444444444444",
};
const input = () => ({ op: "execute", relaySessionId: "relay_1", localTaskId: effect.assignmentId, localActionId: actionId,
  effect: { ...effect } });
const bound = parseExecutionInput(input(), { actionId, approvalRunId }) as BoundEffect;
const dispatchedMs = Date.parse("2026-12-21T00:00:01.000Z");
const decidedAtMs = Date.parse("2026-12-21T00:00:05.000Z");
const approved = { decision: "APPROVED" as const, decidedAtMs };
const rejected = { decision: "REJECTED" as const, decidedAtMs };
const iso = (ms: number) => new Date(ms).toISOString();
function readback(status: "unknown" | "abandoned" | "settled", extra: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = { status, effectId: effect.effectId, effectHash: effect.effectHash,
    assignmentId: effect.assignmentId, computerId: effect.computerId, runId: effect.runId, stepId: effect.stepId,
    attempt: iso(effect.attemptMs), sessionId: effect.sessionId, dispatchedAt: iso(dispatchedMs) };
  if (status === "abandoned") base.settledAt = iso(decidedAtMs + 1000);
  if (status === "settled") Object.assign(base, { outcome: "succeeded", resultHash: "b".repeat(64), settledAt: iso(decidedAtMs + 1000) });
  return { ...base, ...extra };
}

describe("parseExecutionInput", () => {
  it("binds exactly the server effect of an execution grant", () => {
    expect(bound).toEqual(effect);
    expect(Object.isFrozen(bound)).toBe(true);
  });
  it.each([
    ["op", (i: any) => { i.op = "review"; }],
    ["extra input key", (i: any) => { i.amountUsd = 1; }],
    ["extra effect key", (i: any) => { i.effect.proof = "x"; }],
    ["missing effect key", (i: any) => { delete i.effect.sessionId; }],
    ["task is not the assignment", (i: any) => { i.localTaskId = effect.effectId; }],
    ["other action id", (i: any) => { i.localActionId = "d189dfc2-da00-4475-ba9f-34776bcc77e4"; }],
    ["uppercase uuid", (i: any) => { i.effect.effectId = effect.effectId.toUpperCase(); }],
    ["short hash", (i: any) => { i.effect.effectHash = "a".repeat(63); }],
    ["executing run is the approval run", (i: any) => { i.effect.runId = approvalRunId; }],
    ["fractional attempt", (i: any) => { i.effect.attemptMs = 1.5; }],
    ["relay id with slash", (i: any) => { i.relaySessionId = "a/b"; }],
  ])("refuses %s", (_name, mutate) => {
    const value = input();
    mutate(value);
    expect(parseExecutionInput(value, { actionId, approvalRunId })).toBeNull();
  });
  it("refuses a pr16_ step review run as the approval run", () => {
    expect(parseExecutionInput(input(), { actionId, approvalRunId: "pr16_" + actionId })).toBeNull();
  });
});

describe("compareExecution", () => {
  it.each([
    ["unknown after approval is running, never success", readback("unknown"), approved, "running"],
    ["unknown after rejection", readback("unknown"), rejected, "rejected"],
    ["settled succeeded after approval", readback("settled"), approved, "succeeded"],
    ["settled failed after approval", readback("settled", { outcome: "failed" }), approved, "failed"],
    ["abandoned", readback("abandoned"), approved, "abandoned"],
    ["abandoned after rejection", readback("abandoned"), rejected, "abandoned"],
    ["abandoned before the approval", readback("abandoned", { settledAt: iso(decidedAtMs - 1) }), approved, "conflict"],
    ["settled before the approval", readback("settled", { settledAt: iso(decidedAtMs - 1) }), approved, "conflict"],
    ["settled after a rejection", readback("settled"), rejected, "conflict"],
    ["failed after a rejection", readback("settled", { outcome: "failed" }), rejected, "conflict"],
  ] as const)("%s", (_name, value, receipt, expected) => {
    expect(compareExecution(bound, receipt, value)).toBe(expected);
  });
  it.each([
    ["effectId", { effectId: "55555555-5555-4555-8555-555555555555" }],
    ["effectHash", { effectHash: "c".repeat(64) }],
    ["assignment", { assignmentId: "55555555-5555-4555-8555-555555555555" }],
    ["computer", { computerId: "55555555-5555-4555-8555-555555555555" }],
    ["run", { runId: "run_other" }],
    ["step", { stepId: "step_2" }],
    ["attempt", { attempt: iso(effect.attemptMs + 1) }],
    ["session", { sessionId: "55555555-5555-4555-8555-555555555555" }],
    ["dispatched after the decision", { dispatchedAt: iso(decidedAtMs + 1) }],
    ["non-ISO time", { dispatchedAt: "2026-12-21" }],
    ["extra field", { proof: {} }],
    ["unknown outcome", { outcome: "partial" }],
    ["bad result hash", { resultHash: "B".repeat(64) }],
    ["settled before dispatch", { settledAt: iso(dispatchedMs - 1) }],
  ])("refuses a readback with a different %s", (_name, change) => {
    expect(compareExecution(bound, approved, readback("settled", change))).toBe("mismatch");
  });
  it.each([null, "settled", [], { status: "done" }, readback("unknown", { settledAt: iso(decidedAtMs) })])(
    "refuses a malformed readback %#", value => {
      expect(compareExecution(bound, approved, value)).toBe("mismatch");
    });
});

const send = vi.fn<typeof fetch>();
const owner = { userId: "u1", tenantId: "t1", token: "synthetic", generation: 3 };
let controller: AbortController;
beforeEach(() => {
  controller = new AbortController();
  send.mockReset().mockRejectedValue(new Error("Unexpected request"));
  vi.stubGlobal("fetch", send);
  setAuthSessionAccessor(() => owner);
});
afterEach(() => {
  setAuthSessionAccessor(null);
  vi.unstubAllGlobals();
});

describe("readExecutionResult", () => {
  it("reads the MOB-04 settlement privately with the owner token", async () => {
    send.mockResolvedValueOnce(Response.json(readback("settled")));
    expect(await readExecutionResult(bound, approved, "synthetic", controller.signal)).toBe("succeeded");
    const [url, options] = send.mock.calls[0];
    expect(String(url)).toMatch(new RegExp("/api/v1/executor/v1/effects/" + effect.effectId + "$"));
    expect(options).toMatchObject({ method: "GET", cache: "no-store", redirect: "error",
      headers: { Authorization: "Bearer synthetic", "Cache-Control": "no-store" } });
    expect(options?.body).toBeUndefined();
  });
  it.each([404, 409, 500])("treats HTTP %s as unavailable, never a result", async status => {
    send.mockResolvedValueOnce(Response.json({ error: "x" }, { status }));
    expect(await readExecutionResult(bound, approved, "synthetic", controller.signal)).toBe("unavailable");
  });
  it("drops a readback that arrives after the phone session ended", async () => {
    send.mockImplementationOnce(async () => { controller.abort(); return Response.json(readback("settled")); });
    expect(await readExecutionResult(bound, approved, "synthetic", controller.signal)).toBe("unavailable");
  });
  it("makes no request without a verified receipt, a token or a live phone", async () => {
    expect(await readExecutionResult(bound, null, "synthetic", controller.signal)).toBe("unavailable");
    expect(await readExecutionResult(bound, approved, null, controller.signal)).toBe("unavailable");
    controller.abort();
    expect(await readExecutionResult(bound, approved, "synthetic", controller.signal)).toBe("unavailable");
    expect(send).not.toHaveBeenCalled();
  });
});

// The phone link: verified review bytes for an execution grant.
const pairedId = "p16_" + actionId;
const handle = "b".repeat(64);
const recipient = { approvalId: pairedId, runId: approvalRunId, pipelineId: "p1", companyId: "c1" };
const digest = async (text: string) => createHash("sha256").update(text).digest("hex");
async function grant(toolName = EXECUTION_TOOL, value: unknown = input(), runId = approvalRunId) {
  const body = JSON.stringify({ amountUsd: null, input: value, runId, tenantId: "t1", toolName, type: "SPEND", v: 1 });
  // The platform canonical form sorts keys; build it the same way for the hash.
  const sort = (v: any): any => Array.isArray(v) ? v.map(sort) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
  const canonical = JSON.stringify(sort(JSON.parse(body)));
  return { companyId: "c1", pipelineId: "p1", surface: "desktop",
    fields: { userId: "u1", tenantId: "t1", sessionId: "s", deviceId: "d", keyId: "k", approvalId: pairedId,
      runId, actionId, actionHash: "v1:" + await digest(canonical), expiresAtMs: Date.now() + 60000, nonce: "a".repeat(32) },
    action: { toolName, amountUsd: null, input: value } };
}
const phone = (): PhoneSession => ({ credential: () => ({ deviceId: "d", keyId: "k" }), userId: "u1", tenantId: "t1", generation: 3,
  active: () => true, enrolled: () => true, signal: controller.signal, handle: () => handle } as PhoneSession);
const replies = (...values: unknown[]) => { for (const v of values) send.mockResolvedValueOnce(Response.json(v)); };

describe("execution grant link", () => {
  it("shows the bound effect and marks it as an execution grant, not review-only", async () => {
    const value = await grant();
    replies({ ...recipient }, value, { ...recipient });
    const change = await readPairedChange(pairedId, owner, api, phone(), () => true, digest);
    expect(change?.execution).toEqual(effect);
    const shown = JSON.parse(change!.text);
    expect(shown).toMatchObject({ executionGrant: true, toolName: EXECUTION_TOOL, runId: approvalRunId, input: { effect } });
    expect(shown.reviewOnly).toBeUndefined();
  });
  it("takes only the relay session that the signed bytes name", async () => {
    for (const [relaySessionId, shown] of [["relay_1", true], ["relay_2", false]] as const) {
      replies({ ...recipient }, { ...await grant(), relaySessionId }, { ...recipient });
      const change = await readPairedChange(pairedId, owner, api, phone(), () => true, digest);
      if (shown) expect(change?.delivery).toMatchObject({ runId: approvalRunId, executingRunId: effect.runId, relaySessionId });
      else expect(change).toBeNull();
      send.mockReset();
    }
  });
  it("refuses an execution grant on a pr16_ review run", async () => {
    const runId = "pr16_" + actionId;
    const value = await grant(EXECUTION_TOOL, input(), runId);
    replies({ ...recipient, runId }, value, { ...recipient, runId });
    expect(await readPairedChange(pairedId, owner, api, phone(), () => true, digest)).toBeNull();
  });
  it("refuses a step review on a non-pr16_ run", async () => {
    const step = { agentRole: "dev", configDigest: "a".repeat(64), gate: "step", name: "review", risk: null, stepIndex: 0, tool: null };
    const value = await grant("pipeline.step.review.v1", step);
    replies({ ...recipient }, value, { ...recipient });
    expect(await readPairedChange(pairedId, owner, api, phone(), () => true, digest)).toBeNull();
  });
  it("refuses an execution grant whose hash does not cover the shown effect", async () => {
    const value = await grant();
    (value.action.input as any).effect.stepId = "step_other";
    replies({ ...recipient }, value, { ...recipient });
    expect(await readPairedChange(pairedId, owner, api, phone(), () => true, digest)).toBeNull();
  });
});

describe("signed decision hand-off", () => {
  it.each([true, false])("passes on the verified receipt only when it matches (match=%s)", async match => {
    const { fields } = await grant();
    const session = { ...phone(), confirmDecision: async () => "A".repeat(86) };
    const decided = Date.now();
    replies({ success: true, approvalId: pairedId, decision: "APPROVED", actionHash: fields.actionHash },
      { ...receipts.approved, decision: match ? "APPROVED" : "REJECTED", decidedAtMs: decided });
    const onReceipt = vi.fn();
    expect(await submitReview(pairedId, "APPROVED", owner, session, () => true, async () => fields, onReceipt)).toBe(match);
    if (match) expect(onReceipt).toHaveBeenCalledWith({ decision: "APPROVED", decidedAtMs: decided });
    else expect(onReceipt).not.toHaveBeenCalled();
  });
  it("does not pass on a receipt decided at or after the grant expiry", async () => {
    const { fields } = await grant();
    const session = { ...phone(), confirmDecision: async () => "A".repeat(86) };
    replies({ success: true, approvalId: pairedId, decision: "APPROVED", actionHash: fields.actionHash },
      { ...receipts.approved, decision: "APPROVED", decidedAtMs: fields.expiresAtMs });
    const onReceipt = vi.fn();
    expect(await submitReview(pairedId, "APPROVED", owner, session, () => true, async () => fields, onReceipt)).toBe(false);
    expect(onReceipt).not.toHaveBeenCalled();
  });
});

describe("leaving the screen while the decision is on its way", () => {
  // The screen (current) may stop the decision up to the POST. After the POST only
  // account, token, pairing and identity may; the receipt is then read and kept.
  async function setup(mutate: (phase: "post" | "receipt") => void) {
    const { fields } = await grant();
    const session = { ...phone(), confirmDecision: async () => "A".repeat(86) };
    const decided = Date.now();
    const urls: string[] = [];
    send.mockImplementation(async input => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/paired/decide")) {
        mutate("post");
        return Response.json({ success: true, approvalId: pairedId, decision: "APPROVED", actionHash: fields.actionHash });
      }
      mutate("receipt");
      return Response.json({ ...receipts.approved, decision: "APPROVED", decidedAtMs: decided });
    });
    return { fields, session, urls, decided };
  }
  it.each(["post", "receipt"] as const)("keeps the receipt when the screen is left before the %s answer", async phase => {
    let onScreen = true;
    const { fields, session, urls, decided } = await setup(p => { if (p === phase) onScreen = false; });
    const onReceipt = vi.fn();
    const ok = await submitReview(pairedId, "APPROVED", { ...owner }, session, () => onScreen, async () => fields, onReceipt);
    expect(ok).toBe(true);
    expect(onReceipt).toHaveBeenCalledWith({ decision: "APPROVED", decidedAtMs: decided });
    // Nothing is sent twice.
    expect(urls.filter(u => u.endsWith("/paired/decide"))).toHaveLength(1);
    expect(urls.filter(u => u.endsWith("/paired/receipt"))).toHaveLength(1);
  });
  it("still stops before the POST when the screen is left", async () => {
    let onScreen = true;
    const { fields, urls } = await setup(() => undefined);
    const session = { ...phone(), confirmDecision: async () => { onScreen = false; return "A".repeat(86); } };
    const onReceipt = vi.fn();
    expect(await submitReview(pairedId, "APPROVED", { ...owner }, session, () => onScreen, async () => fields, onReceipt)).toBe(false);
    expect(urls).toEqual([]);
    expect(onReceipt).not.toHaveBeenCalled();
  });
  it.each(["post", "receipt"] as const)("keeps nothing when the account changes before the %s answer", async phase => {
    const acting = { ...owner };
    const { fields, session } = await setup(p => { if (p === phase) acting.userId = "u2"; });
    const onReceipt = vi.fn();
    expect(await submitReview(pairedId, "APPROVED", acting, session, () => true, async () => fields, onReceipt)).toBe(false);
    expect(onReceipt).not.toHaveBeenCalled();
  });
  it.each(["post", "receipt"] as const)("keeps nothing when the sign-in changes before the %s answer", async phase => {
    const acting = { ...owner };
    const { fields, session } = await setup(p => { if (p === phase) acting.token = "other"; });
    const onReceipt = vi.fn();
    expect(await submitReview(pairedId, "APPROVED", acting, session, () => true, async () => fields, onReceipt)).toBe(false);
    expect(onReceipt).not.toHaveBeenCalled();
  });
  it.each(["post", "receipt"] as const)("keeps nothing when the pairing changes before the %s answer", async phase => {
    let key = "k";
    const { fields, session } = await setup(p => { if (p === phase) key = "k2"; });
    const paired = { ...session, credential: () => ({ deviceId: "d", keyId: key }) } as PhoneSession;
    const onReceipt = vi.fn();
    expect(await submitReview(pairedId, "APPROVED", { ...owner }, paired, () => true, async () => fields, onReceipt)).toBe(false);
    expect(onReceipt).not.toHaveBeenCalled();
  });
  it("keeps nothing when the phone session ends before the receipt answer", async () => {
    const { fields, session } = await setup(p => { if (p === "receipt") controller.abort(); });
    const onReceipt = vi.fn();
    expect(await submitReview(pairedId, "APPROVED", { ...owner }, session, () => true, async () => fields, onReceipt)).toBe(false);
    expect(onReceipt).not.toHaveBeenCalled();
  });
});

// ONY-01 through the flow the approval screen draws from (lib/approvalDecisionFlow.ts,
// real submitReview, real review, routed synthetic server whose answers are held
// back until released). The screen only draws what a visit is told.
describe("approval screen flow: leaving and coming back", () => {
  const gate = () => { let open!: () => void; const wait = new Promise<void>(r => { open = r; }); return { open, wait }; };
  async function world(opts: { holdPost?: boolean; holdReceipt?: boolean; signing?: Promise<void> } = {}) {
    forgetAllDecisions();
    const value = await grant();
    const { fields } = value;
    const decided = Date.now();
    const post = gate(), receipt = gate();
    if (!opts.holdPost) post.open();
    if (!opts.holdReceipt) receipt.open();
    const calls = { decide: 0, receipt: 0 };
    let state: "unknown" | "settled" = "unknown";
    let instead: (() => Response | Promise<Response>) | undefined, noReceipt = false;
    send.mockImplementation(async input => {
      const url = String(input);
      if (url.endsWith("/recipient")) return Response.json({ ...recipient });
      if (url.endsWith("/paired/review")) return Response.json(value);
      if (url.endsWith("/paired/decide")) {
        calls.decide++;
        await post.wait;
        if (instead) return instead();
        return Response.json({ success: true, approvalId: pairedId, decision: "APPROVED", actionHash: fields.actionHash });
      }
      if (url.endsWith("/paired/receipt")) {
        calls.receipt++;
        await receipt.wait;
        if (noReceipt) return Response.json({}, { status: 500 });
        return Response.json({ ...receipts.approved, decision: "APPROVED", decidedAtMs: decided });
      }
      if (url.endsWith("/executor/v1/effects/" + effect.effectId)) {
        return Response.json(state === "settled"
          ? readback("settled", { dispatchedAt: iso(decided - 1000), settledAt: iso(decided + 1000) })
          : readback("unknown", { dispatchedAt: iso(decided - 1000) }));
      }
      throw new Error("Unexpected request " + url);
    });
    const session = { ...phone(), confirmDecision: async () => { await opts.signing; return "A".repeat(86); } };
    const account = { ...owner };
    const change = (await readPairedChange(pairedId, account, api, session, () => true, digest))!;
    expect(change.execution).toEqual(effect);
    const onScreen = { here: true };
    const sent = submitDecision({ id: pairedId, owner: account, phone: session, review: change, choice: "APPROVED",
      visible: () => onScreen.here, here: () => onScreen.here });
    const until = async (n: () => number, to: number) => { for (let i = 0; i < 200 && n() < to; i++) await new Promise(r => setTimeout(r, 5)); };
    return { post, receipt, calls, session, account, change, onScreen, sent, until, settle: () => { state = "settled"; },
      answer: (reply: () => Response | Promise<Response>) => { instead = reply; post.open(); },
      breakReceipt: () => { noReceipt = true; receipt.open(); } };
  }
  const visit = (w: { account: typeof owner; session: PhoneSession }, who = w.account, phoneArg: PhoneSession = w.session) => {
    const seen: DecisionView[] = [];
    const handle = visitDecision(pairedId, who, phoneArg, v => seen.push(v));
    return { first: handle.view, seen, stop: handle.stop };
  };

  it("leave and return before the POST answer: a new visit sees it is on its way, then the outcome", async () => {
    const w = await world({ holdPost: true });
    await w.until(() => w.calls.decide, 1);
    w.onScreen.here = false; // the person left while the POST is on its way
    const back = visit(w);
    expect(back.first).toEqual({ state: "pending", choice: "APPROVED" });
    w.post.open();
    const done = await w.sent;
    expect(done.ok).toBe(true);
    expect(done.show).toBe(false); // the old visit draws nothing
    expect(back.seen).toHaveLength(1);
    expect(back.seen[0]).toMatchObject({ state: "done", choice: "APPROVED", effect, signed: { decision: "APPROVED" } });
    const view = back.seen[0] as Extract<DecisionView, { state: "done" }>;
    expect(await readExecutionResult(view.effect!, view.signed, owner.token, w.session.signal)).toBe("running");
    w.settle();
    expect(await readExecutionResult(view.effect!, view.signed, owner.token, w.session.signal)).toBe("succeeded");
    expect(w.calls).toEqual({ decide: 1, receipt: 1 });
  });
  it("leave and return before the receipt: same", async () => {
    const w = await world({ holdReceipt: true });
    await w.until(() => w.calls.receipt, 1);
    w.onScreen.here = false;
    const back = visit(w);
    expect(back.first).toMatchObject({ state: "pending" });
    w.receipt.open();
    await w.sent;
    expect(back.seen[0]).toMatchObject({ state: "done", choice: "APPROVED" });
    expect(w.calls).toEqual({ decide: 1, receipt: 1 });
  });
  it("Back and the same notification again (a new tap) finds the outcome and cannot decide twice", async () => {
    const w = await world();
    const done = await w.sent;
    expect(done.show).toBe(true);
    // No tap is an input: any later visit of this approval, new tap or not, sees the same record.
    expect(visit(w).first).toMatchObject({ state: "done", choice: "APPROVED", effect });
    expect(visit(w).first).toMatchObject({ state: "done" });
    const again = await submitDecision({ id: pairedId, owner: w.account, phone: w.session, review: w.change, choice: "REJECTED",
      visible: () => true, here: () => true });
    expect(again).toEqual({ ok: false, known: true, show: true, signed: null }); // the first answer stands
    expect(w.calls).toEqual({ decide: 1, receipt: 1 });
  });
  it("a receipt arriving with the screen still open is shown", async () => {
    const w = await world({ holdReceipt: true });
    await w.until(() => w.calls.receipt, 1);
    w.receipt.open();
    expect((await w.sent).show).toBe(true);
  });
  it("sign-out after leaving: nothing is kept or shown", async () => {
    const w = await world({ holdPost: true });
    await w.until(() => w.calls.decide, 1);
    w.onScreen.here = false;
    const back = visit(w);
    expect(back.first.state).toBe("pending");
    controller.abort(); // the phone session ends
    expect(back.seen).toEqual([{ state: "none" }]);
    w.post.open();
    expect((await w.sent).ok).toBe(false);
    expect(visit(w).first.state).toBe("none");
  });
  it("sign-out after the outcome: the record is gone from memory", async () => {
    const w = await world();
    await w.sent;
    expect(visit(w).first.state).toBe("done");
    controller.abort();
    expect(visit(w).first.state).toBe("none");
  });
  it.each([
    ["another user", { userId: "u2" }],
    ["another company", { tenantId: "t2" }],
    ["a new sign-in", { generation: 4 }],
  ])("%s never sees it", async (_name, change) => {
    const w = await world();
    await w.sent;
    expect(visit(w, { ...w.account, ...change }).first.state).toBe("none");
    expect(visit(w).first.state).toBe("none");
  });
  it("another phone session never sees it", async () => {
    const w = await world();
    await w.sent;
    expect(visit(w, w.account, phone()).first.state).toBe("none");
  });
  // Everything the server or the network can answer to a POST that went out.
  async function lost(reply: () => Response | Promise<Response>, receipt: () => Response) {
    const w = await world({ holdPost: true });
    await w.until(() => w.calls.decide, 1);
    w.onScreen.here = false;
    const back = visit(w);
    const urls: string[] = [];
    send.mockReset().mockImplementation(async input => { urls.push(String(input)); return receipt(); });
    w.answer(reply);
    expect((await w.sent).ok).toBe(false);
    return { ...w, back, urls };
  }
  const seenBy = (w: { back: { seen: DecisionView[] } }) => w.back.seen.map(v => v.state);
  const down = () => Response.json({ error: "Not found" }, { status: 404 });
  it.each([
    ["no answer", () => Promise.reject(new Error("down"))],
    ["404, which a repeated POST also gets", down],
    ["500", () => Response.json({}, { status: 500 })],
    ["a reply that is not JSON", () => new Response("<html>")],
    ["another decision in the reply", () => Response.json({ success: true, approvalId: pairedId, decision: "REJECTED", actionHash: "x" })],
  ])("a POST with %s: not known, and the look-up finds the receipt without a second decision", async (_name, reply) => {
    const w = await lost(reply, down);
    expect(seenBy(w)).toEqual(["unknown"]);
    expect(visit(w).first).toEqual({ state: "unknown", choice: "APPROVED", looking: false });
    await lookUpDecision(pairedId, w.account, w.session);
    expect(visit(w).first).toMatchObject({ state: "unknown", looking: false });
    send.mockReset().mockImplementation(async input => { w.urls.push(String(input)); return Response.json({ ...receipts.approved, decidedAtMs: Date.now() }); });
    await lookUpDecision(pairedId, w.account, w.session);
    expect(visit(w).first).toMatchObject({ state: "done", choice: "APPROVED", effect, signed: { decision: "APPROVED" } });
    const again = await submitDecision({ id: pairedId, owner: w.account, phone: w.session, review: w.change, choice: "REJECTED",
      visible: () => true, here: () => true });
    expect(again.ok).toBe(false);
    expect(w.calls.decide).toBe(1);
    // `urls` holds every request after the first POST: receipts only.
    expect(w.urls.length).toBeGreaterThan(1);
    expect(w.urls.filter(u => !u.endsWith("/approvals/paired/receipt"))).toEqual([]);
  });
  it("an accepted POST whose receipt cannot be read is not known either", async () => {
    const w = await world({ holdReceipt: true });
    await w.until(() => w.calls.receipt, 1);
    w.onScreen.here = false;
    const back = visit(w);
    send.mockReset().mockImplementation(async () => down());
    w.breakReceipt();
    expect((await w.sent).ok).toBe(false);
    expect(back.seen).toEqual([{ state: "unknown", choice: "APPROVED", looking: false }]);
  });
  it.each([400, 401, 403, 426, 429])("a POST turned away with %s decided nothing: no record", async status => {
    const w = await lost(() => Response.json({}, { status }), down);
    expect(seenBy(w)).toEqual(["none"]);
    expect(visit(w).first.state).toBe("none");
    expect((await w.sent).say).toBe("approvals.waiting.notTaken"); // it left the phone: not "nothing was sent"
  });
  describe.each([["RUN_BUDGET_NO_ROOM", "approvals.waiting.noRoom"], ["RUN_BUDGET_UNREADABLE", "approvals.waiting.unreadable"]])("a signed yes answered with %s", (code, say) => {
    async function heldBack() {
      forgetAllDecisions();
      const { fields } = await grant();
      const bodies: { decision: string; envelope: { signature: string } }[] = [];
      let held = true;
      send.mockReset().mockImplementation(async (input, init) => {
        if (String(input).endsWith("/paired/receipt")) return Response.json({ ...receipts[bodies.at(-1)!.decision === "APPROVED" ? "approved" : "rejected"], decidedAtMs: Date.now() });
        bodies.push(JSON.parse(String(init!.body)));
        return held && bodies.at(-1)!.decision === "APPROVED" ? Response.json({ error: "Budget", code }, { status: 409 })
          : Response.json({ success: true, approvalId: pairedId, decision: bodies.at(-1)!.decision, actionHash: fields.actionHash });
      });
      const sign = vi.fn(async (input: string) => (input.includes("APPROVED") ? "A" : "B").repeat(85) + "A");
      const session = { ...phone(), confirmDecision: sign };
      const account = { ...owner };
      let now = fields;
      const tap = (choice: "APPROVED" | "REJECTED") => submitDecision({ id: pairedId, owner: account, phone: session, choice,
        visible: () => true, here: () => true,
        review: { execution: null, decide: (c, visible, onReceipt, watch) => submitReview(pairedId, c, account, session, visible, async () => now, onReceipt, watch) } });
      expect(await tap("APPROVED")).toEqual({ ok: false, known: false, show: false, signed: null, say });
      expect(visit({ account, session }).first.state).toBe("none"); // neither uncertain nor decided
      expect(bodies).toHaveLength(1); // nothing is sent again by itself
      return { bodies, sign, tap, room: () => { held = false; }, renew: () => { now = { ...fields, nonce: "N".repeat(32) }; } };
    }
    it("stays open, and the next tap sends the same signature", async () => {
      const w = await heldBack();
      expect((await w.tap("APPROVED")).say).toBe(say);
      w.room();
      expect(await w.tap("APPROVED")).toMatchObject({ ok: true, known: true });
      expect(w.sign).toHaveBeenCalledTimes(1);
      expect(w.bodies.map(b => b.envelope)).toEqual([w.bodies[0].envelope, w.bodies[0].envelope, w.bodies[0].envelope]);
      expect((await w.tap("APPROVED")).ok).toBe(false);
      expect(w.bodies).toHaveLength(3); // decided: never sent again
    });
    it("a no afterwards has its own signature", async () => {
      const w = await heldBack();
      expect(await w.tap("REJECTED")).toMatchObject({ ok: true });
      expect(w.sign).toHaveBeenCalledTimes(2);
      expect(w.bodies[1].decision).toBe("REJECTED");
      expect(w.bodies[1].envelope.signature).not.toBe(w.bodies[0].envelope.signature);
    });
    it("a later answer that never left the phone takes nothing away: yes and no still work", async () => {
      const w = await heldBack();
      w.sign.mockRejectedValueOnce(new Error("cancelled"));
      expect((await w.tap("REJECTED")).ok).toBe(false);
      expect(w.bodies).toHaveLength(1);
      expect((await w.tap("APPROVED")).say).toBe(say);
      expect(w.bodies[1].envelope).toEqual(w.bodies[0].envelope);
      expect(await w.tap("REJECTED")).toMatchObject({ ok: true });
    });
    it.each(["turned away", "offline"])("%s after that: the signature is still there", async how => {
      const w = await heldBack();
      w.room();
      if (how === "turned away") send.mockImplementationOnce(async () => Response.json({}, { status: 429 }));
      else setOfflineModeAccessor(() => true);
      try { expect(await w.tap("APPROVED")).toMatchObject({ ok: false, known: false }); } finally { setOfflineModeAccessor(null); }
      expect(await w.tap("APPROVED")).toMatchObject({ ok: true });
      expect(w.sign).toHaveBeenCalledTimes(1);
    });
    it("what was signed is no longer the same: signed anew",async () => {
      const w = await heldBack();
      w.renew(); w.room();
      expect(await w.tap("APPROVED")).toMatchObject({ ok: true });
      expect(w.sign).toHaveBeenCalledTimes(2);
    });
  });
  it("a phone set to offline right before the POST sent nothing: the attempt is taken back", async () => {
    const { fields } = await grant();
    const session = { ...phone(), confirmDecision: async () => "A".repeat(86) };
    const watch = { sent: vi.fn(), refused: vi.fn() };
    let reads = 0;
    try {
      expect(await submitReview(pairedId, "APPROVED", { ...owner }, session, () => true, async () => {
        if (++reads === 2) setOfflineModeAccessor(() => true);
        return fields;
      }, undefined, watch)).toBe(false);
    } finally { setOfflineModeAccessor(null); }
    expect(watch.sent).toHaveBeenCalledTimes(1);
    expect(watch.refused).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    answers(fields);
    expect(await submitReview(pairedId, "REJECTED", { ...owner }, session, () => true, async () => fields)).toBe(true);
    expect(posts()).toEqual(["REJECTED"]);
  });
  // The server that takes whatever is sent, and what was sent to it.
  const answers = (fields: { actionHash: string }) => send.mockReset().mockImplementation(async (input, init) => {
    const last = posts().at(-1)!;
    return String(input).endsWith("/paired/receipt") ? Response.json({ ...receipts[last === "APPROVED" ? "approved" : "rejected"], decidedAtMs: Date.now() })
      : Response.json({ success: true, approvalId: pairedId, decision: JSON.parse(String(init!.body)).decision, actionHash: fields.actionHash });
  });
  const posts = () => send.mock.calls.filter(c => String(c[0]).endsWith("/paired/decide")).map(c => JSON.parse(String(c[1]!.body)).decision);
  it.each(["not read", "screen gone", "the reads differ", "signing cancelled", "turned away", "no answer"])("%s: the next tap is free, a no as well as a yes, and two at once send one", async fault => {
    for (const next of ["REJECTED", "APPROVED"] as const) {
      const { fields } = await grant();
      let sign = async () => "A".repeat(86);
      const session = { ...phone(), confirmDecision: () => sign() };
      const tap = (choice: "APPROVED" | "REJECTED", read: () => Promise<typeof fields | null>, seen = () => true) =>
        submitReview(pairedId, choice, { ...owner }, session, seen, read);
      answers(fields);
      const left = fault === "turned away" || fault === "no answer";
      if (fault === "turned away") send.mockImplementationOnce(async () => Response.json({}, { status: 429 }));
      if (fault === "no answer") send.mockImplementationOnce(async () => { throw new TypeError("network"); });
      if (fault === "signing cancelled") sign = async () => { throw new Error("cancelled"); };
      let reads = 0, seen = true;
      expect(await tap("APPROVED", async () => {
        reads++;
        if (fault === "screen gone") seen = false;
        return fault === "not read" ? null : fault === "the reads differ" && reads === 2 ? { ...fields, nonce: "N".repeat(32) } : fields;
      }, () => seen)).toBe(false);
      expect(posts()).toEqual(left ? ["APPROVED"] : []);
      sign = async () => "A".repeat(86);
      expect(await Promise.all([tap(next, async () => fields), tap(next, async () => fields)])).toEqual([true, false]);
      expect(posts()).toEqual([...(left ? ["APPROVED"] : []), next]);
      expect(await tap(next, async () => fields)).toBe(false); // decided
      expect(posts()).toHaveLength(left ? 2 : 1);
    }
  });
  it("a receipt for the other decision, or one after the expiry, leaves it not known", async () => {
    const w = await lost(down, () => Response.json({ ...receipts.rejected, decidedAtMs: Date.now() }));
    await lookUpDecision(pairedId, w.account, w.session);
    expect(visit(w).first.state).toBe("unknown");
    send.mockReset().mockImplementation(async () => Response.json({ ...receipts.approved, decidedAtMs: w.change.expiresAtMs }));
    await lookUpDecision(pairedId, w.account, w.session);
    expect(visit(w).first.state).toBe("unknown");
  });
  it("a lost answer: the request is free again only when the server still shows it", async () => {
    const w = await lost(down, down);
    const v = visit(w);
    for (const read of [async () => false, async () => { throw new Error("network"); }]) {
      await lookUpDecision(pairedId, w.account, w.session, read);
      expect(visit(w).first.state).toBe("unknown");
    }
    await lookUpDecision(pairedId, w.account, w.session, async () => true);
    expect(v.seen.at(-1)).toEqual({ state: "none", say: "approvals.waiting.notRecorded" });
    expect(visit(w).first.state).toBe("none");
    // With a receipt the request is not read at all.
    const done = await lost(down, down);
    send.mockReset().mockImplementation(async () => Response.json({ ...receipts.approved, decidedAtMs: Date.now() }));
    const read = vi.fn(async () => true);
    await lookUpDecision(pairedId, done.account, done.session, read);
    expect(read).not.toHaveBeenCalled();
    expect(visit(done).first.state).toBe("done");
  });
  describe("a yes that was not recorded when asked and arrives later", () => {
    async function late(times: number) {
      forgetAllDecisions();
      const { fields } = await grant();
      let sign = async () => "A".repeat(86), recorded = false, open = true;
      const session = { ...phone(), confirmDecision: () => sign() }, account = { ...owner };
      send.mockReset().mockImplementation(async input => String(input).endsWith("/paired/receipt") && recorded
        ? Response.json({ ...receipts.approved, decidedAtMs: Date.now() }) : Response.json({}, { status: 404 }));
      const tap = (choice: "APPROVED" | "REJECTED") => submitDecision({ id: pairedId, owner: account, phone: session, choice, visible: () => true, here: () => true,
        review: { execution: null, decide: (c, visible, onReceipt, watch) => submitReview(pairedId, c, account, session, visible, async () => open ? fields : null, onReceipt, watch) } });
      for (const choice of (["APPROVED", "REJECTED"] as const).slice(0, times)) {
        await tap(choice);
        await lookUpDecision(pairedId, account, session, async () => true);
        expect(visit({ account, session }).first.state).toBe("none");
      }
      return { account, session, tap, arrive: () => { recorded = true; }, close: () => { open = false; },
        signing: (then: () => void) => { sign = async () => { then(); return "A".repeat(86); }; } };
    }
    const yes = { state: "done", choice: "APPROVED" };
    it.each([1, 2])("before a no that is refused for it (%i answers were lost)", async times => {
      const w = await late(times);
      w.arrive();
      expect(await w.tap("REJECTED")).toMatchObject({ ok: false, known: true });
      await lookUpDecision(pairedId, w.account, w.session, async () => false);
      expect(visit(w).first).toMatchObject(yes);
    });
    it("while the person signs the no: the yes is told, not that nothing was sent", async () => {
      const w = await late(1);
      w.signing(() => { w.arrive(); w.close(); });
      expect(await w.tap("REJECTED")).toMatchObject({ ok: false, known: true, show: true });
      expect(visit(w).first).toMatchObject(yes);
    });
    it("while the person only reads: the closed review finds it, for this sign-in only", async () => {
      const w = await late(1);
      expect(await settledByEarlier(pairedId, w.account, w.session)).toBe(false);
      w.arrive();
      expect(await settledByEarlier(pairedId, { ...w.account, userId: "other" }, w.session)).toBe(false);
      // Two visits ask at the same time: both hear it, whichever wrote it down.
      expect(await Promise.all([1, 2].map(() => settledByEarlier(pairedId, w.account, w.session)))).toEqual([true, true]);
      expect(visit(w).first).toMatchObject(yes);
    });
    it("an answer that was never sent from here is not told as one of this person", async () => {
      const w = await late(0);
      w.arrive();
      await w.tap("REJECTED");
      await lookUpDecision(pairedId, w.account, w.session, async () => false);
      expect(visit(w).first).toMatchObject({ state: "unknown", choice: "REJECTED" });
    });
  });
  it("looks up with the token of now, and another account cannot look", async () => {
    const w = await lost(down, down);
    send.mockReset().mockImplementation(async () => Response.json({ ...receipts.approved, decidedAtMs: Date.now() }));
    await lookUpDecision(pairedId, { ...w.account, token: "rotated" }, w.session);
    expect(new Headers(send.mock.calls[0][1]?.headers).get("Authorization")).toBe("Bearer rotated");
    expect(visit(w).first.state).toBe("done");
    const other = await lost(down, down);
    send.mockReset();
    await lookUpDecision(pairedId, { ...other.account, userId: "u2" }, other.session);
    expect(send).not.toHaveBeenCalled();
    expect(visit(other).first.state).toBe("none");
  });
  it("sign-out while looking keeps nothing", async () => {
    const w = await lost(down, down);
    send.mockReset().mockImplementation(async () => { controller.abort(); return Response.json({ ...receipts.approved, decidedAtMs: Date.now() }); });
    await lookUpDecision(pairedId, w.account, w.session);
    expect(visit(w).first.state).toBe("none");
  });
  it("is on its way only from the POST on: not while the person signs", async () => {
    const signing = gate();
    const w = await world({ holdPost: true, signing: signing.wait });
    expect(visit(w).first.state).toBe("none");
    expect(w.calls.decide).toBe(0);
    signing.open();
    await w.until(() => w.calls.decide, 1);
    expect(visit(w).first).toEqual({ state: "pending", choice: "APPROVED" });
    w.post.open();
    await w.sent;
  });
  it("left while signing: nothing is sent and nothing is kept", async () => {
    const signing = gate();
    const w = await world({ signing: signing.wait });
    w.onScreen.here = false;
    signing.open();
    expect(await w.sent).toEqual({ ok: false, known: false, show: false, signed: null });
    expect(w.calls).toEqual({ decide: 0, receipt: 0 });
    expect(visit(w).first.state).toBe("none");
  });
});

describe("copy", () => {
  it("has every key in all 14 locales, translated outside English", () => {
    const keys = Object.keys(EXECUTION_COPY_FOR_TESTS.en).sort();
    expect(Object.keys(EXECUTION_COPY_FOR_TESTS)).toHaveLength(14);
    for (const [locale, copy] of Object.entries(EXECUTION_COPY_FOR_TESTS)) {
      expect(Object.keys(copy).sort()).toEqual(keys);
      for (const key of keys) {
        const text = copy[key as keyof typeof copy];
        expect(text.trim()).not.toBe("");
        if (locale !== "en") expect(text).not.toBe(EXECUTION_COPY_FOR_TESTS.en[key as keyof typeof copy]);
      }
    }
    expect(executionCopy("running")).toMatch(/not a success/);
  });
  it("the notice no longer says the decision does not start or stop the step, and claims nothing ran", () => {
    for (const [locale, copy] of Object.entries(EXECUTION_COPY_FOR_TESTS)) {
      expect(copy.notice, locale).not.toBe("");
    }
    const en = EXECUTION_COPY_FOR_TESTS.en.notice;
    expect(en).not.toMatch(/does not yet/i);
    expect(en).toMatch(/allow it to run once/);
    expect(en).toMatch(/until the computer reports/);
    // The Turkish and German notices say the same (spot check of two locales).
    expect(EXECUTION_COPY_FOR_TESTS.tr.notice).toMatch(/izin vermezsin/);
    expect(EXECUTION_COPY_FOR_TESTS.de.notice).toMatch(/mit Ablehnung nicht/);
  });
});

// ONY-01 whole path with an execution grant: the phone link, the signed
// decision, the gated effect on the server and the result shown on the phone.
// A routed synthetic server; the server state is changed between phone reads.
describe("execution grant whole path", () => {
  type Server = { state: "unknown" | "settled" | "abandoned"; dispatchedAt?: number; settledAt?: number; outcome?: string };
  async function run(choice: "APPROVED" | "REJECTED", server: Server) {
    const value = await grant();
    const { fields } = value;
    const decided = Date.now();
    send.mockImplementation(async input => {
      const url = String(input);
      if (url.endsWith("/recipient")) return Response.json({ ...recipient });
      if (url.endsWith("/paired/review")) return Response.json(value);
      if (url.endsWith("/paired/decide")) {
        return Response.json({ success: true, approvalId: pairedId, decision: choice, actionHash: fields.actionHash });
      }
      if (url.endsWith("/paired/receipt")) {
        return Response.json({ ...(choice === "APPROVED" ? receipts.approved : receipts.rejected), decision: choice, decidedAtMs: decided });
      }
      if (url.endsWith("/executor/v1/effects/" + effect.effectId)) {
        const extra: Record<string, unknown> = { dispatchedAt: iso(server.dispatchedAt ?? decided - 1000) };
        if (server.state !== "unknown") extra.settledAt = iso(server.settledAt ?? decided + 1000);
        if (server.outcome) extra.outcome = server.outcome;
        return Response.json(readback(server.state, extra));
      }
      throw new Error("Unexpected request " + url);
    });
    const session = { ...phone(), confirmDecision: async () => "A".repeat(86) };
    const change = await readPairedChange(pairedId, owner, api, session, () => true, digest);
    expect(change?.execution).toEqual(effect);
    const box: { signed: { decision: "APPROVED" | "REJECTED"; decidedAtMs: number } | null } = { signed: null };
    const ok = await change!.decide(choice, () => true, signed => { box.signed = signed; });
    return { change: change!, ok, signed: box.signed, session };
  }
  beforeEach(() => forgetAllDecisions());

  it("approve: the decision is signed, the grant effect settles after it, the phone shows success", async () => {
    const server: Server = { state: "unknown" };
    const { change, ok, signed, session } = await run("APPROVED", server);
    expect(ok).toBe(true);
    expect(signed?.decision).toBe("APPROVED");
    // Dispatched, not settled: the phone must not claim the step ran.
    expect(await readExecutionResult(change.execution!, signed, owner.token, session.signal)).toBe("running");
    // The computer consumed the grant and settled after the decision.
    server.state = "settled";
    server.outcome = "succeeded";
    expect(await readExecutionResult(change.execution!, signed, owner.token, session.signal)).toBe("succeeded");
    server.outcome = "failed";
    expect(await readExecutionResult(change.execution!, signed, owner.token, session.signal)).toBe("failed");
  });
  it("reject: never shown as success, even if a result later exists", async () => {
    const server: Server = { state: "unknown" };
    const { change, ok, signed, session } = await run("REJECTED", server);
    expect(ok).toBe(true);
    expect(await readExecutionResult(change.execution!, signed, owner.token, session.signal)).toBe("rejected");
    server.state = "settled";
    server.outcome = "succeeded";
    expect(await readExecutionResult(change.execution!, signed, owner.token, session.signal)).toBe("conflict");
  });
  it("a result settled before the decision (not gated by it) is a conflict, not success", async () => {
    const decided = Date.now();
    const { change, signed, session } = await run("APPROVED", { state: "settled", outcome: "succeeded", settledAt: decided - 500 });
    expect(await readExecutionResult(change.execution!, signed, owner.token, session.signal)).toBe("conflict");
  });
});

