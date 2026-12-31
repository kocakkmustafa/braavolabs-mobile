import receipts from "./auditReceipt.fixture.json";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, setApiRefreshHook, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";
import { readRecipientTarget, type PhoneSession } from "./approvalRecipient";
import { APPROVAL_PUSH_DETAIL, bindApprovalTap, chatAsk } from "./approvalTarget";

import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { readPairedChange } from "./pairedReview";

import { submitReview } from "./pairedDecision";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
const owner = { userId: "u1", tenantId: "t1", token: "synthetic", generation: 3 };
const proof = { approvalId: "a1", runId: "r1", pipelineId: "p1", companyId: "c1" };
const row = { id: "a1", type: "SPEND", runId: "r1", status: "PENDING",
  run: { id: "r1", pipeline: { id: "p1", company: { id: "c1" } } },
  description: "Projected only", metadata: {}, amountUsd: "3", createdAt: "2026-01-01T00:00:00Z" };
const run = { id: "r1", pipelineId: "p1", pipeline: { id: "p1", companyId: "c1", company: { id: "c1", tenantId: "t1" } },
  approvals: [{ id: "a1", type: "SPEND", runId: "r1", status: "PENDING", tenantId: "t1" }] };
const send = vi.fn<typeof fetch>();
const reply = (data: unknown, status = 200) => send.mockResolvedValueOnce(Response.json(data, { status }));
function scope() {
  reply({ id: "u1", tenant: { id: "t1" } });
  reply([row]);
  reply(run);
}
const handle = "b".repeat(64);
let phone: PhoneSession;
let controller: AbortController;
let account = { ...owner };
const current = () => owner.userId === account.userId && owner.tenantId === account.tenantId &&
  owner.generation === account.generation && owner.token === account.token;
const load = () => readRecipientTarget("a1", owner, api, phone, current);

beforeEach(() => {
  account = { ...owner };
  controller = new AbortController();
  phone = { credential: () => ({ deviceId: "d", keyId: "k" }), userId: "u1", tenantId: "t1", generation: 3, active: () => true, enrolled: () => true, signal: controller.signal, handle: () => handle };
  send.mockReset().mockRejectedValue(new Error("Unexpected request"));
  vi.stubGlobal("fetch", send);
  setAuthSessionAccessor(() => account);
});
afterEach(() => {
  setApiRefreshHook(null);
  setAuthSessionAccessor(null);
  setOfflineModeAccessor(null);
  vi.unstubAllGlobals();
});

it("reads a pending card only between two exact recipient proofs", async () => {
  expect(APPROVAL_PUSH_DETAIL).toBe(false);
  reply(proof); scope(); reply(proof);
  expect(await load()).toEqual(row);
  const path = "/approvals/a1/recipient";
  expect(send.mock.calls.map(([url]) => String(url).split("/api/v1")[1])).toEqual([
    path, "/users/me", "/approvals?status=PENDING&limit=100", "/runs/r1", path,
  ]);
  for (const [url, options] of send.mock.calls) {
    expect(String(url)).not.toContain(handle);
    expect(options?.body).toBeUndefined();
    expect(options?.cache).toBe("no-store");
    expect(options?.method ?? "GET").toBe("GET");
    const headers = new Headers(options?.headers);
    expect(headers.get("authorization")).toBe("Bearer synthetic");
    const recipient = String(url).endsWith(path);
    expect(headers.get("X-Braavo-Pairing-Handle")).toBe(recipient ? handle : null);
    if (recipient) expect(options?.redirect).toBe("error");
  }
});

it.each([{ tenantId: "other" }, { userId: "other" }, { generation: 2 }, { handle: () => null },
  { handle: () => owner.token }, { handle: () => " " }, { handle: () => { throw new Error("expired"); } }])(
  "never dispatches with missing or foreign phone authority %#", async change => {
    phone = { ...phone, ...change };
    expect(await load()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

it.each([null, [], {}, { ...proof, approvalId: "other" }, { ...proof, companyId: "../x" },
  { ...proof, runId: null }, { ...proof, pipelineId: ["p1"] }, { ...proof, extra: true }])(
  "rejects malformed proof before listing approvals %#", async data => {
    reply(data);
    expect(await load()).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

it.each(["companyId", "pipelineId", "runId"])("does not fetch a run on %s mismatch", async key => {
  reply({ ...proof, [key]: "other" }); scope();
  expect(await load()).toBeNull();
  expect(send).toHaveBeenCalledTimes(3);
});

it.each(["companyId", "pipelineId", "runId", "approvalId"])("rejects changed %s on final read", async key => {
  reply(proof); scope(); reply({ ...proof, [key]: "other" });
  expect(await load()).toBeNull();
  expect(send).toHaveBeenCalledTimes(5);
});

it.each([201, 302, 401, 403, 404, 500, 0])("never retries or falls back after recipient failure %i", async status => {
  const refresh = vi.fn(async () => "rotated");
  setApiRefreshHook(refresh);
  if (status) reply({}, status);
  else send.mockRejectedValueOnce(new Error("offline"));
  expect(await load()).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(["revoked", "generation", "token", "user", "tenant", "404"])("suppresses late proof after %s", async cause => {
  reply(proof); scope();
  send.mockImplementationOnce(async () => {
    if (cause === "revoked") controller.abort();
    if (cause === "generation") account.generation++;
    if (cause === "token") account.token = "rotated";
    if (cause === "tenant") account.tenantId = "other";
    if (cause === "user") account.userId = "other";
    return Response.json(proof, { status: cause === "404" ? 404 : 200 });
  });
  expect(await load()).toBeNull();
  expect(send).toHaveBeenCalledTimes(5);
});

it("does not open an expired record under a pending-only binding", async () => {
  reply(proof); reply({ id: "u1", tenant: { id: "t1" } }); reply([]); reply([{ ...row, status: "EXPIRED" }]);
  expect(await load()).toBeNull();
  expect(send).toHaveBeenCalledTimes(4);
});

it("never submits a request for a retired phone session", async () => {
  controller.abort();
  expect(await load()).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("cannot substitute the access token even when it looks like a phone handle", async () => {
  expect(await readRecipientTarget("a1", { ...owner, token: handle }, api, phone, () => true)).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("does not read the profile when the account changes during the first proof", async () => {
  send.mockImplementationOnce(async () => {
    account.userId = "other";
    return Response.json(proof);
  });
  expect(await load()).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each(["1", "true"])("rejects the redirect-unsafe RN fallback %s", async value => {
  vi.stubEnv("EXPO_PUBLIC_USE_RN_FETCH", value);
  try {
    expect(await load()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([299999, 300000])("pins the original issued session even if the expiry timer is delayed at %i ms", async age => {
  const { createApprovalPhone } = await import("./approvalPhone");
  const sessions = createApprovalPhone(() => account, () => () => {});
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  try {
    reply({ handle }, 201);
    expect(await sessions.start("synthetic-password", controller.signal)).toBe(true);
    phone = sessions.read()!;
    expect(await load()).toBeNull();
    // Isolate the original session timer. Enrollment HTTP is exercised in pairingEnrollment.test.
    phone = { ...phone, enrolled: () => true };
    reply(proof); scope();
    send.mockImplementationOnce(async () => {
      now = age;
      return Response.json(proof);
    });
    expect(await load()).toEqual(age === 300000 ? null : row);
    expect(send).toHaveBeenCalledTimes(6);
    expect(phone.signal.aborted).toBe(false);
    const issuance = send.mock.calls[0][1];
    expect(new Headers(issuance?.headers).has("X-Braavo-Pairing-Handle")).toBe(false);
    expect(new Headers(send.mock.calls[5][1]?.headers).get("X-Braavo-Pairing-Handle")).toBe(handle);
  } finally {
    sessions.end();
    clock.mockRestore();
  }
});

const uuid = "e189dfc2-da00-4475-ba9f-34776bcc77e4";
const pairedId = "p16_" + uuid;
const recipient = { ...proof, runId: "pr16_" + uuid, approvalId: pairedId };
const digest = async (text: string) => createHash("sha256").update(text).digest("hex");
async function review(name = "review") {
  const input = { agentRole: "dev", configDigest: "a".repeat(64), gate: "step", name, risk: null, stepIndex: 0, tool: null };
  const toolName = "pipeline.step.review.v1";
  const body = JSON.stringify({ amountUsd: null, input, runId: recipient.runId, tenantId: "t1", toolName, type: "SPEND", v: 1 });
  return { companyId: "c1", pipelineId: "p1", surface: "desktop",
    fields: { userId: "u1", tenantId: "t1", sessionId: "s", deviceId: "d", keyId: "k", approvalId: pairedId,
      runId: recipient.runId, actionId: uuid, actionHash: "v1:" + await digest(body), expiresAtMs: Date.now() + 60000, nonce: "a".repeat(32) },
    action: { toolName, amountUsd: null, input } };
}
const change = () => readPairedChange(pairedId, owner, api, phone, current, digest);
it("reads the exact change with a private authenticated POST and no legacy lookup", async () => {
  const value = await review();
  reply(recipient);
  reply(value);
  reply(recipient);
  const result = await change();
  expect(JSON.parse(result!.text)).toMatchObject({ ...value.action, surface: "desktop", reviewOnly: true, runId: recipient.runId });
  // The signed Stop binds to exactly these verified fields.
  expect(result!.delivery).toEqual({ ...value.fields, relaySessionId: null, executingRunId: null });
  expect(Object.isFrozen(result!.delivery)).toBe(true);
  expect(send).toHaveBeenCalledTimes(3);
  const [url, options] = send.mock.calls[1];
  expect(String(url)).toMatch(new RegExp("/approvals/" + pairedId + "/paired/review$"));
  expect(options).toMatchObject({ method: "POST", body: "{}", cache: "no-store", redirect: "error",
    headers: { "X-Braavo-Pairing-Handle": handle } });
});

it("writes every character that shows nothing as its escape, and checks the change as it was sent", async () => {
  const name = "a b­cㅤd️e\u{e0041}f‮g";
  const value = await review(name);
  reply(recipient);
  reply(value);
  reply(recipient);
  const result = (await change())!;
  const escaped = ["a", "00a0b", "00adc", "3164d", "fe0fe", "db40", "dc41f", "202eg"].join(String.fromCharCode(92) + "u");
  expect(result.text).toContain(`"name": "${escaped}"`);
  expect(JSON.parse(result.text).input).toEqual(value.action.input);
  expect(result.delivery.actionHash).toBe(value.fields.actionHash);
});

it("takes the relay session of the review into the delivery and its binding, and no other extra key", async () => {
  const value = await review();
  const read = async (extra: object) => {
    reply(recipient);
    reply({ ...value, ...extra });
    reply(recipient);
    const result = await change();
    send.mockReset();
    return result;
  };
  const plain = (await read({}))!;
  const named = (await read({ relaySessionId: "relay1" }))!;
  expect(named.delivery).toEqual({ ...value.fields, relaySessionId: "relay1", executingRunId: null });
  expect(named.text).toBe(plain.text);
  expect(named.binding).not.toBe(plain.binding);
  for (const extra of [{ relaySessionId: "" }, { relaySessionId: 'r"' }, { relaySessionId: null }, { relaySessionId: 1 },
    { relaySessionId: "r".repeat(201) }, { relaySessionId: "relay1", runId: "x" }, { other: "relay1" }])
    expect(await read(extra)).toBeNull();
});

it.each(["device", "key", "hash", "input", "user", "expiry", "surface", "recheck", "revoked"])("hides paired changes on %s mismatch", async fault => {
  const value = await review();
  if (fault === "device") value.fields.deviceId = "other";
  if (fault === "key") value.fields.keyId = "other";
  if (fault === "input") value.action.input.name = "changed";
  if (fault === "hash") value.fields.actionHash = "v1:" + "0".repeat(64);
  if (fault === "user") value.fields.userId = "other";
  if (fault === "expiry") value.fields.expiresAtMs = Date.now();
  if (fault === "surface") value.surface = "remote";
  reply(recipient);
  reply(value);
  reply(fault === "recheck" ? { ...recipient, companyId: "changed" } : recipient);
  if (fault === "revoked") controller.abort();
  expect(await change()).toBeNull();
});

it("pins nonce and action identity even when the displayed step is unchanged", async () => {
  const value = await review();
  const fetchReview = async () => {
    reply(recipient);
    reply(value);
    reply(recipient);
    return (await change())!;
  };
  const initial = await fetchReview();
  value.fields.nonce = "b".repeat(32);
  const altered = await fetchReview();
  expect(altered.text).toBe(initial.text);
  expect(altered.binding).not.toBe(initial.binding);
  value.fields.actionId = "d189dfc2-da00-4475-ba9f-34776bcc77e4";
  expect((await fetchReview()).binding).not.toBe(altered.binding);
});

it("rejects an enrollment change during the authenticated read", async () => {
  const value = await review();
  reply(recipient);
  reply(value);
  reply(recipient);
  let keyId = "k";
  const session = { ...phone, credential: () => ({ deviceId: "d", keyId }) };
  expect(await readPairedChange(pairedId, owner, api, session, current, async body => {
    keyId = "replacement";
    return digest(body);
  })).toBeNull();
});

it.each(["REJECTED", "APPROVED"] as const)("signs the owner session for %s and authenticates the phone separately", async decision => {
  const { fields } = await review();
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const confirmDecision = vi.fn(async (text: string) =>
    sign("sha256", Buffer.from(text), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"));
  const session = { ...phone, confirmDecision };
  const reread = vi.fn(async () => fields);
  reply({ success: true, approvalId: pairedId, decision, actionHash: fields.actionHash });
  reply({ ...receipts.approved, decision, decidedAtMs: Date.now() });
  const submit = () => submitReview(pairedId, decision, owner, session, current, reread);
  expect(await Promise.all([submit(), submit()])).toEqual([true, false]);
  expect(reread).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(2);
  const [lookup, request] = send.mock.calls[1];
  expect(String(lookup)).toMatch(/\/approvals\/paired\/receipt$/);
  expect(request).toMatchObject({ method: "POST", cache: "no-store", redirect: "error",
    body: JSON.stringify({ approvalId: pairedId }), headers: { Authorization: "Bearer synthetic" } });
  expect(JSON.stringify(request)).not.toContain(handle);
  const [url, options] = send.mock.calls[0];
  expect(String(url)).toMatch(/\/paired\/decide$/);
  expect(options).toMatchObject({ method: "POST", cache: "no-store", redirect: "error",
    headers: { "X-Braavo-Pairing-Handle": handle } });
  const body = JSON.parse(String(options!.body));
  expect(body).toEqual({ confirmed: true, decision, envelope: { protocol: "braavo.signed-approval",
    version: 1, algorithm: "ES256", payload: { ...fields, decision }, signature: expect.any(String) } });
  const text = JSON.stringify(["braavo.signed-approval", 1, "ES256", "t1", "u1", "d", "k", "s",
    recipient.runId, pairedId, uuid, fields.actionHash, fields.nonce, fields.expiresAtMs, decision]);
  expect(verify("sha256", Buffer.from(text), { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(body.envelope.signature, "base64url"))).toBe(true);
});

it.each([["REJECTED", false], ["REJECTED", true], ["APPROVED", false], ["APPROVED", true]] as const)(
  "with new AI requests blocked the review is read and a %s (asked for in the chat: %s) is let through only as a no", async (decision, viaChat) => {
    setOfflineModeAccessor(() => true);
    const value = await review();
    reply(recipient); reply(value); reply(recipient);
    const shown = await change();
    expect(shown).not.toBeNull();
    if (viaChat) bindApprovalTap(pairedId, owner, { updateId: "77", decision, until: Date.now() + 60_000 });
    try {
      send.mockClear();
      if (decision === "REJECTED") {
        reply({ success: true, approvalId: pairedId, decision, actionHash: value.fields.actionHash });
        reply({ ...receipts.approved, decision, decidedAtMs: Date.now() });
      }
      const watch = { sent: vi.fn(), refused: vi.fn() };
      const session = { ...phone, confirmDecision: async () => "A".repeat(86) };
      expect(await submitReview(pairedId, decision, owner, session, current, async () => shown!.delivery, undefined, watch)).toBe(decision === "REJECTED");
      expect(send).toHaveBeenCalledTimes(decision === "REJECTED" ? 2 : 0);
      // A yes stays on the phone, and the person reads which setting holds it.
      expect(watch.refused.mock.calls).toEqual(decision === "REJECTED" ? [] : [["chat.errOfflineBlocked"]]);
    } finally { bindApprovalTap("", owner); }
  });

// AJS-10: a decision asked for in the Telegram chat carries the message it answers, and only then.
it.each([
  ["the asked choice", "APPROVED", 60_000, pairedId, true], ["the other choice", "REJECTED", 60_000, pairedId, false],
  ["a message out of time", "APPROVED", -1, pairedId, false], ["a message about another approval", "APPROVED", 60_000, "p16_other", false],
] as const)("sends the signed decision for %s to the right route", async (_name, decision, left, about, viaChat) => {
  const { fields } = await review();
  bindApprovalTap(about, owner, { updateId: "77", decision: "APPROVED", until: Date.now() + left });
  try {
    reply({ success: true, approvalId: pairedId, decision, actionHash: fields.actionHash });
    reply({ ...receipts.approved, decision, decidedAtMs: Date.now() });
    const session = { ...phone, confirmDecision: async () => "A".repeat(86) };
    expect(await submitReview(pairedId, decision, owner, session, current, async () => fields)).toBe(true);
    const [url, options] = send.mock.calls[0];
    expect(String(url).endsWith("/telegram/v1/decide")).toBe(viaChat);
    expect(String(url).endsWith("/approvals/" + pairedId + "/paired/decide")).toBe(!viaChat);
    // It answers once: nothing sent later goes to the chat's route.
    expect(chatAsk(about, owner, "APPROVED")).toBeNull();
    expect(JSON.parse(String(options!.body))).toEqual({ ...(viaChat && { updateId: "77" }), decision, confirmed: true, envelope: expect.any(Object) });
  } finally { bindApprovalTap("", owner); }
});

it.each(["cancel", "revoked", "expired", "sessionId", "nonce", "deviceId", "lost", "wrong reply"])("%s gives no yes, and holds no later answer up", async fault => {
  const { fields } = await review();
  const session = { ...phone, confirmDecision: async () => {
    if (fault === "cancel") throw Error();
    if (fault === "revoked") controller.abort();
    return "A".repeat(86);
  } };
  if (fault === "expired") fields.expiresAtMs = Date.now();
  const sent = ["lost", "wrong reply"].includes(fault);
  if (fault === "wrong reply") reply({ success: true, approvalId: pairedId, decision: "REJECTED", actionHash: fields.actionHash });
  const reread = vi.fn().mockResolvedValueOnce(fields).mockResolvedValue(sent ? fields : { ...fields, [fault]: "changed" });
  const submit = () => submitReview(pairedId, "APPROVED", owner, session, current, reread);
  expect(await submit()).toBe(false);
  expect(send).toHaveBeenCalledTimes(sent ? 1 : 0);
  // Decided meanwhile: the server no longer shows the request, so nothing is sent a second time.
  expect(await submitReview(pairedId, "APPROVED", owner, session, current, async () => null)).toBe(false);
  expect(send).toHaveBeenCalledTimes(sent ? 1 : 0);
  if (fault === "revoked") return; // the phone session is over
  const open = { ...fields, expiresAtMs: Date.now() + 60000 };
  reply({ success: true, approvalId: pairedId, decision: "REJECTED", actionHash: fields.actionHash });
  reply({ ...receipts.approved, decision: "REJECTED", decidedAtMs: Date.now() });
  expect(await submitReview(pairedId, "REJECTED", owner, { ...session, confirmDecision: async () => "B".repeat(85) + "A" }, current, async () => open)).toBe(true);
});

it.each(["missing", "unauthorized", "other decision", "late", "extra", "switched", "rotated", "stopped", "lost"])(
  "does not report an acknowledged decision when receipt is %s", async fault => {
    const { fields } = await review();
    let keyId = "k";
    const session = { ...phone, credential: () => ({ deviceId: "d", keyId }), confirmDecision: async () => "A".repeat(86) };
    reply({ success: true, approvalId: pairedId, decision: "APPROVED", actionHash: fields.actionHash });
    const refresh = vi.fn();
    setApiRefreshHook(refresh);
    send.mockImplementationOnce(async () => {
      if (fault === "lost") throw Error();
      if (fault === "switched") account.generation++;
      if (fault === "rotated") keyId = "other";
      if (fault === "stopped") controller.abort();
      const receipt = { ...receipts.approved, decidedAtMs: Date.now() };
      if (fault === "other decision") receipt.decision = "REJECTED";
      if (fault === "late") receipt.decidedAtMs = fields.expiresAtMs;
      if (fault === "extra") Object.assign(receipt.scope = { ...receipt.scope }, { nonce: "unexpected" });
      return Response.json(receipt, { status: fault === "missing" ? 404 : fault === "unauthorized" ? 401 : 200 });
    });
    const submit = () => submitReview(pairedId, "APPROVED", owner, session, current, async () => fields);
    expect(await submit()).toBe(false);
    expect(await submit()).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
    expect(refresh).not.toHaveBeenCalled();
  });
