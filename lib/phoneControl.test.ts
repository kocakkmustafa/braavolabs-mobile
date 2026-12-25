import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, setAuthSessionAccessor } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { externalCopy } from "./externalAutomationCopy";
import { readPairedChange } from "./pairedReview";
import { askPhoneControl, canSignControl, parsePhoneControl, phoneControlCopy, PHONE_CONTROL_TOOL } from "./phoneControl";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));

// Synthetic values only. The input is the platform's phoneControlInput (OTO-02).
const actionId = "e189dfc2-da00-4475-ba9f-34776bcc77e4";
const approvalRunId = "pex_run_1";
const bound = { actionId, approvalRunId };
const input = () => ({
  approvalId: "ap_1", runId: "run_1", connectionId: "cn_1", action: "PAUSE", targetId: "flow-9", binding: "v1:bound", runStepId: "st_1",
  revision: "a".repeat(64), localTaskId: "ap_1", relaySessionId: "rs_1", localActionId: actionId,
});

describe("parsePhoneControl", () => {
  it("reads the action and the automation", () => {
    expect(parsePhoneControl(input(), bound)).toEqual({ action: "PAUSE", targetId: "flow-9" });
    expect(parsePhoneControl({ ...input(), action: "RESUME" }, bound)?.action).toBe("RESUME");
  });
  it.each([
    ["retry", (i: any) => { i.action = "RETRY"; }],
    ["stop", (i: any) => { i.action = "STOP"; }],
    ["a paired approval as the control", (i: any) => { i.approvalId = i.localTaskId = "p16_x"; }],
    ["another task", (i: any) => { i.localTaskId = "ap_2"; }],
    ["another action id", (i: any) => { i.localActionId = "other"; }],
    ["the approval run as the control's run", (i: any) => { i.runId = approvalRunId; }],
    ["a target with a direction mark", (i: any) => { i.targetId = "flow‮9"; }],
    ["a target with a space", (i: any) => { i.targetId = "flow 9"; }],
    ["a short revision", (i: any) => { i.revision = "a"; }],
    ["an empty binding", (i: any) => { i.binding = ""; }],
    ["an extra key", (i: any) => { i.note = "x"; }],
    ["a missing key", (i: any) => { delete i.runStepId; }],
  ])("refuses %s", (_name, mutate) => {
    const value = input();
    mutate(value);
    expect(parsePhoneControl(value, bound)).toBeNull();
  });
  it("refuses a run that is not a separate waiting run, and anything that is not an object", () => {
    expect(parsePhoneControl(input(), { actionId, approvalRunId: "run_2" })).toBeNull();
    for (const value of [null, "x", [], undefined]) expect(parsePhoneControl(value, bound)).toBeNull();
  });
  it("says what will happen, with the automation isolated", () => {
    const copy = phoneControlCopy({ action: "RESUME", targetId: "flow-9" });
    expect(copy).toContain(`${externalCopy("resume")}: ⁦flow-9⁩`);
    expect(copy).toContain(externalCopy("signNotice"));
  });
});

const send = vi.fn();
const session = { token: "synthetic", tenantId: "t1", userId: "u1", generation: 3 };
const owner = session as never;
const pairedId = "p16_" + actionId;
const phoneOf = (more: object = {}) => ({ credential: () => ({ deviceId: "d", keyId: "k" }), userId: "u1", tenantId: "t1", generation: 3,
  active: () => true, enrolled: () => true, signal: new AbortController().signal, handle: () => "b".repeat(64),
  confirmDecision: async () => null, ...more }) as unknown as PhoneSession;
beforeEach(() => { vi.stubGlobal("fetch", send); setAuthSessionAccessor(() => owner); });
afterEach(() => { send.mockReset(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("the phone link of a control", () => {
  const digest = async (text: string) => createHash("sha256").update(text).digest("hex");
  const sort = (v: any): any => v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
  async function read(value: unknown, runId = approvalRunId, more: object = {}) {
    const action = { toolName: PHONE_CONTROL_TOOL, amountUsd: null, input: value };
    const hash = "v1:" + await digest(JSON.stringify(sort({ v: 1, tenantId: "t1", runId, type: "SPEND", ...action })));
    const recipient = { approvalId: pairedId, runId, pipelineId: "p1", companyId: "c1" };
    for (const reply of [recipient, { companyId: "c1", pipelineId: "p1", surface: "desktop", action, ...more,
      fields: { userId: "u1", tenantId: "t1", sessionId: "s", deviceId: "d", keyId: "k", approvalId: pairedId, runId, actionId,
        actionHash: hash, expiresAtMs: Date.now() + 60000, nonce: "a".repeat(32) } }, recipient])
      send.mockResolvedValueOnce(Response.json(reply));
    return readPairedChange(pairedId, owner, api, phoneOf(), () => true, digest);
  }
  it("shows the control from the signed bytes, not as a review without effect", async () => {
    const change = await read(input());
    expect(change?.control).toEqual({ action: "PAUSE", targetId: "flow-9" });
    expect(change?.site).toBeNull();
    const shown = JSON.parse(change!.text);
    expect(shown).toMatchObject({ externalControl: true, toolName: PHONE_CONTROL_TOOL });
    expect(shown.reviewOnly).toBeUndefined();
  });
  it("shows nothing for a control it does not fully understand, or on a review run", async () => {
    expect(await read({ ...input(), action: "STOP" })).toBeNull();
    expect(await read({ ...input(), localActionId: "other" })).toBeNull();
    expect(await read(input(), "pr16_" + actionId)).toBeNull();
  });
});

describe("asking for a grant", () => {
  const view = { action: "PAUSE", approvalId: "ap_1" } as never;
  it("posts an empty question with the phone's handle and takes only a paired id", async () => {
    send.mockResolvedValueOnce(Response.json({ approvalId: pairedId }));
    expect(await askPhoneControl(view, owner, phoneOf())).toBe(pairedId);
    const [url, init] = send.mock.calls[0]!;
    expect(String(url)).toMatch(/\/approvals\/ap_1\/paired\/control$/);
    expect(init).toMatchObject({ method: "POST", body: "{}" });
    expect(new Headers(init.headers).get("X-Braavo-Pairing-Handle")).toBe("b".repeat(64));
    for (const reply of [Response.json({ approvalId: "ap_1" }), Response.json({}), Response.json({ error: "no" }, { status: 404 })]) {
      send.mockResolvedValueOnce(reply);
      expect(await askPhoneControl(view, owner, phoneOf())).toBeNull();
    }
    send.mockRejectedValueOnce(new TypeError("Network request failed"));
    expect(await askPhoneControl(view, owner, phoneOf())).toBeNull();
  });
  it("OTO-02: asked again after its time, it takes the new id", async () => {
    const next = "p16_" + randomUUID();
    send.mockResolvedValueOnce(Response.json({ approvalId: pairedId })).mockResolvedValueOnce(Response.json({ approvalId: next }));
    expect([await askPhoneControl(view, owner, phoneOf()), await askPhoneControl(view, owner, phoneOf())]).toEqual([pairedId, next]);
  });
  it("asks nothing without a handle, and drops the answer when the phone changed meanwhile", async () => {
    expect(await askPhoneControl(view, owner, phoneOf({ handle: () => null }))).toBeNull();
    expect(send).not.toHaveBeenCalled();
    let active = true;
    send.mockImplementationOnce(async () => { active = false; return Response.json({ approvalId: pairedId }); });
    expect(await askPhoneControl(view, owner, phoneOf({ active: () => active }))).toBeNull();
  });
  it("is not offered while the approval screen is off", () => {
    vi.stubEnv("EXPO_PUBLIC_EXTERNAL_AUTOMATION", "1");
    expect(canSignControl(view, phoneOf(), owner)).toBe(false);
  });
});
