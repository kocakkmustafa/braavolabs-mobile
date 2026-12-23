import { generateKeyPairSync, sign, verify } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { heldStop, holdStop, rereadStop, signedStopEnabled } from "./signedStop";
import { noteRunStatus, noteStop, onStopOutcome, stopOutcome } from "./stopOutcome";
import { createApprovalPhone } from "./approvalPhone";
import { openPhoneKey, type PhoneBridge } from "./phoneKey";
import { SUPPORTED_LOCALES, setLocale, t } from "./i18n";
import type { PhoneSession } from "./approvalRecipient";

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => {}) } }));
vi.mock("expo-crypto", () => ({ getRandomBytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)) }));

const handle = "a".repeat(64);
const owner = { token: "synthetic", userId: "u1", tenantId: "t1", generation: 1 };
const approvalId = "p16_e189dfc2-da00-4475-ba9f-34776bcc77e4";
const delivery = { approvalId, tenantId: "t1", userId: "u1", deviceId: "d", keyId: "k", sessionId: "s", runId: "run1", relaySessionId: "relay1", executingRunId: null };
const { approvalId: _id, executingRunId: _run, ...fields } = delivery;
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const r = (c: string) => c.repeat(32);
const receipt = (over: object = {}) => ({ protocol: "braavo.stop-audit", version: 1, receiptRef: r("1"), actorRef: r("2"), deviceRef: r("3"),
  sessionRef: r("4"), phoneSessionRef: r("5"), decision: "STOPPED", decidedAtMs: Date.now(),
  scope: { tenantRef: r("6"), runRef: r("7"), approvalRef: r("8"), actionRef: r("9") }, ...over });

const send = vi.fn<typeof fetch>();
let life: AbortController;
let confirmStop: ReturnType<typeof vi.fn<(input: string, signal: AbortSignal) => Promise<string>>>;
let phone: PhoneSession;
const reply = (data: unknown, status = 200) => send.mockResolvedValueOnce(Response.json(data, { status }));
// The server's own answer: it names the run and nonce of the attempt it is asked about.
const attempted = (init?: RequestInit) => {
  const sent = JSON.parse(String(init!.body));
  return { runId: "run1", nonce: sent.nonce ?? sent.envelope.payload.nonce };
};
const replySaved = (over: (attempt: { runId: string; nonce: string }) => object = () => ({})) =>
  send.mockImplementationOnce(async (_url, init) =>
    Response.json({ recorded: true, receipt: receipt(), attempt: attempted(init), ...over(attempted(init)) }));
const calls = (op: string) => send.mock.calls.filter(([url]) => String(url).endsWith("/paired-stops/v1/" + op)).length;
const settle = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
const body = (call: number) => JSON.parse(String(send.mock.calls[call][1]!.body));

beforeEach(() => {
  vi.stubEnv("EXPO_PUBLIC_SIGNED_STOP", "1");
  send.mockReset().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", send);
  life = new AbortController();
  confirmStop = vi.fn(async (input: string) =>
    sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"));
  phone = { userId: "u1", tenantId: "t1", generation: 1, signal: life.signal, enrolled: () => true, active: () => !life.signal.aborted,
    handle: () => handle, credential: () => ({ deviceId: "d", keyId: "k" }), confirmStop };
});
afterEach(() => { life.abort(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function held() {
  reply({ fields });
  await holdStop(delivery, owner, phone);
  return heldStop("run1", owner, phone)!;
}

it("is OFF by default: no request and nothing held", async () => {
  vi.stubEnv("EXPO_PUBLIC_SIGNED_STOP", undefined as never);
  expect(signedStopEnabled()).toBe(false);
  await holdStop(delivery, owner, phone);
  expect(send).not.toHaveBeenCalled();
  expect(heldStop("run1", owner, phone)).toBeNull();
});

it("signs and submits the exact contract envelope once and accepts only the receipt", async () => {
  const record = await held();
  expect(String(send.mock.calls[0][0])).toMatch(/\/paired-stops\/v1\/review$/);
  expect(body(0)).toEqual({ approvalId });
  replySaved();
  const before = Date.now();
  expect(await record()).toBe("recorded");
  const [url, options] = send.mock.calls[1];
  expect(String(url)).toMatch(/\/paired-stops\/v1\/record$/);
  expect(options).toMatchObject({ method: "POST", cache: "no-store", redirect: "error",
    headers: { Authorization: "Bearer synthetic", "X-Braavo-Pairing-Handle": handle } });
  const sent = body(1);
  const p = sent.envelope.payload;
  expect(sent).toEqual({ approvalId, confirmed: true, envelope: { protocol: "braavo.signed-stop", version: 1, algorithm: "ES256",
    payload: { ...fields, nonce: expect.stringMatching(/^[A-Za-z0-9_-]{32}$/), expiresAtMs: expect.any(Number) },
    signature: expect.stringMatching(/^[A-Za-z0-9_-]{86}$/) } });
  expect(p.expiresAtMs).toBeGreaterThan(before);
  expect(p.expiresAtMs).toBeLessThanOrEqual(Date.now() + 120000);
  const text = JSON.stringify(["braavo.signed-stop", 1, "ES256", "t1", "u1", "d", "k", "s", "run1", "relay1", p.nonce, p.expiresAtMs]);
  expect(confirmStop).toHaveBeenCalledExactlyOnceWith(text, life.signal);
  expect(verify("sha256", Buffer.from(text), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sent.envelope.signature, "base64url"))).toBe(true);
  // One attempt per run and phone session, also through a repeated press or a reopened delivery.
  expect(await record()).toBe("failed");
  await holdStop(delivery, owner, phone);
  expect(heldStop("run1", owner, phone)).toBeNull();
  expect(send).toHaveBeenCalledTimes(2);
});

it.each(["tenantId", "userId", "deviceId", "keyId", "sessionId", "runId", "relaySessionId"])("holds nothing when the reviewed %s differs from the delivery", async key => {
  reply({ fields: { ...fields, [key]: "other" } });
  await holdStop(delivery, owner, phone);
  expect(heldStop("run1", owner, phone)).toBeNull();
  expect(heldStop("other", owner, phone)).toBeNull();
  expect(confirmStop).not.toHaveBeenCalled();
});

it("holds the Stop of the executing run that an execution grant names, and of no third run", async () => {
  const grant = { ...delivery, runId: "pex_1", executingRunId: "run1" };
  reply({ fields });
  await holdStop(grant, owner, phone);
  expect(heldStop("run1", owner, phone)).not.toBeNull();
  expect(heldStop("pex_1", owner, phone)).toBeNull();
  phone = { ...phone };
  reply({ fields: { ...fields, runId: "run3" } });
  await holdStop(grant, owner, phone);
  for (const id of ["run1", "run3", "pex_1"]) expect(heldStop(id, owner, phone)).toBeNull();
});

it("a newer delivery of the same run replaces an unused one, never a signed one", async () => {
  await held();
  const next = { ...delivery, approvalId: "p16_next", relaySessionId: "relay2" };
  reply({ fields: { ...fields, relaySessionId: "relay2" } });
  await holdStop(next, owner, phone);
  replySaved();
  expect(await heldStop("run1", owner, phone)!()).toBe("recorded");
  expect(body(2)).toMatchObject({ approvalId: "p16_next", envelope: { payload: { relaySessionId: "relay2" } } });
  reply({ fields });
  await holdStop({ ...delivery, approvalId: "p16_third" }, owner, phone);
  expect(heldStop("run1", owner, phone)).toBeNull();
});

it("the delivery opened last wins, however late the answer about an earlier one arrives", async () => {
  let late!: (r: Response) => void;
  send.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
  const first = holdStop(delivery, owner, phone);
  reply({ fields: { ...fields, relaySessionId: "relay2" } });
  await holdStop({ ...delivery, approvalId: "p16_next", relaySessionId: "relay2" }, owner, phone);
  late(Response.json({ fields }));
  await first;
  replySaved();
  expect(await heldStop("run1", owner, phone)!()).toBe("recorded");
  expect(body(2)).toMatchObject({ approvalId: "p16_next" });
});

it("a delivery that arrives while the Stop is being confirmed allows no second signature", async () => {
  const record = await held();
  reply({ fields: { ...fields, relaySessionId: "relay2" } });
  await holdStop({ ...delivery, approvalId: "p16_next", relaySessionId: "relay2" }, owner, phone);
  replySaved();
  expect(await record()).toBe("recorded");
  expect(heldStop("run1", owner, phone)).toBeNull();
});

it("asks and holds nothing while the review names no relay session", async () => {
  await holdStop({ ...delivery, relaySessionId: null }, owner, phone);
  expect(send).not.toHaveBeenCalled();
  expect(heldStop("run1", owner, phone)).toBeNull();
});

it.each([{ fields: { ...fields, extra: "x" } }, { fields, extra: true }, { fields: { ...fields, relaySessionId: 'x"' } },
  { fields: { ...fields, relaySessionId: undefined } }, null, []])("holds nothing for a malformed review %#", async value => {
  reply(value);
  await holdStop(delivery, owner, phone);
  expect(heldStop("run1", owner, phone)).toBeNull();
});

it("may ask again after a failed review, and only for this run, account and key", async () => {
  await holdStop(delivery, owner, phone);
  expect(heldStop("run1", owner, phone)).toBeNull();
  await held();
  expect(heldStop("run1", owner, phone)).not.toBeNull();
  expect(heldStop("run2", owner, phone)).toBeNull();
  expect(heldStop("run1", owner, null)).toBeNull();
  expect(heldStop("run1", { ...owner, userId: "u2" }, phone)).toBeNull();
  expect(heldStop("run1", owner, { ...phone })).toBeNull();
  life.abort();
  expect(heldStop("run1", owner, phone)).toBeNull();
});

it("uses a fresh nonce for every attempt", async () => {
  const nonces = new Set<string>();
  for (let i = 0; i < 3; i++) {
    phone = { ...phone };
    const record = await held();
    replySaved();
    await record();
    nonces.add(body(send.mock.calls.length - 1).envelope.payload.nonce);
  }
  expect(nonces.size).toBe(3);
});

it.each(["cancelled", "malformed", "revoked", "expired"])("sends nothing when signing is %s", async fault => {
  const record = await held();
  if (fault === "expired") vi.useFakeTimers({ toFake: ["Date"] });
  confirmStop.mockImplementationOnce(async () => {
    if (fault === "cancelled") throw new Error("cancelled");
    if (fault === "revoked") life.abort();
    if (fault === "expired") vi.setSystemTime(Date.now() + 60000);
    return fault === "malformed" ? "A".repeat(85) : "A".repeat(86);
  });
  expect(await record()).toBe("failed");
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([400, 401, 403, 429])("reports a refusal %i as not recorded", async status => {
  const record = await held();
  reply({ error: "Not found" }, status);
  expect(await record()).toBe("failed");
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([404, 408, 500, 503, 201])("reports status %i as unknown and never retries", async status => {
  const record = await held();
  reply({ recorded: true, receipt: receipt() }, status);
  expect(await record()).toBe("unknown");
  expect(calls("record")).toBe(1);
});

it("reports a lost reply as unknown", async () => {
  expect(await (await held())()).toBe("unknown");
});

it.each([
  ["no attempt", () => ({ attempt: undefined })], ["another run", a => ({ attempt: { ...a, runId: "run2" } })],
  ["another nonce", a => ({ attempt: { ...a, nonce: "0".repeat(32) } })], ["extra attempt key", a => ({ attempt: { ...a, stopped: true } })],
  ["no receipt", () => ({ receipt: undefined })], ["not recorded", () => ({ recorded: false })],
  ["extra key", () => ({ stopped: true })], ["extra receipt key", () => ({ receipt: receipt({ email: "x" }) })],
  ["decision receipt", () => ({ receipt: receipt({ protocol: "braavo.decision-audit", decision: "APPROVED" }) })],
  ["same sessions", () => ({ receipt: receipt({ phoneSessionRef: r("4") }) })],
  ["bad scope", () => ({ receipt: receipt({ scope: {} }) })],
  ["older receipt", () => ({ receipt: receipt({ decidedAtMs: Date.now() - 120000 }) })],
  ["late receipt", () => ({ receipt: receipt({ decidedAtMs: Date.now() + 120000 }) })],
] as [string, (attempt: { runId: string; nonce: string }) => object][])("never claims success for %s", async (_name, over) => {
  const record = await held();
  replySaved(over); // the answer
  replySaved(over); // the same fault in the later read
  expect(await record()).toBe("unknown");
  await new Promise(done => setTimeout(done, 20)); // the read has ended, its answer was judged
  expect(send.mock.settledResults.at(-1)).toMatchObject({ type: "fulfilled", value: { bodyUsed: true } });
  expect(calls("receipt")).toBe(1);
  expect(stopOutcome(owner, "run1")).toBe("unknown");
});

it("finds a lost receipt again, at once, without sending the record twice", async () => {
  const record = await held();
  const heard: string[] = [];
  const seen: unknown[] = [];
  const stop = onStopOutcome(() => seen.push(stopOutcome(owner, "run1")));
  send.mockRejectedValueOnce(new Error("lost"));
  replySaved();
  expect(await record(outcome => heard.push(outcome))).toBe("unknown");
  await vi.waitFor(() => expect(heard).toEqual(["unknown", "recorded"]));
  stop();
  expect(seen).toEqual(["signing", "unknown", "recorded"]);
  const { nonce } = body(1).envelope.payload;
  expect(String(send.mock.calls[2][0])).toMatch(/\/paired-stops\/v1\/receipt$/);
  expect(body(2)).toEqual({ approvalId, nonce });
  expect(send.mock.calls[2][1]).toMatchObject({ method: "POST", cache: "no-store", redirect: "error",
    headers: { Authorization: "Bearer synthetic", "X-Braavo-Pairing-Handle": handle } });
  rereadStop("run1"); // nothing left to read
  await settle();
  expect(calls("record")).toBe(1);
  expect(calls("receipt")).toBe(1);
});

it("reads again after 3 s, 10 s and on request, one read at a time, and a 404 stays unknown", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const record = await held();
  send.mockImplementation(async () => Response.json({ error: "Not found" }, { status: 404 }));
  expect(await record()).toBe("unknown");
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("receipt")).toBe(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(calls("receipt")).toBe(2);
  await vi.advanceTimersByTimeAsync(7000);
  expect(calls("receipt")).toBe(3);
  await vi.advanceTimersByTimeAsync(60000);
  expect(calls("receipt")).toBe(3);
  expect(stopOutcome(owner, "run1")).toBe("unknown");
  rereadStop("run2");
  let answer!: (r: Response) => void;
  send.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  rereadStop("run1");
  rereadStop("run1");
  await vi.advanceTimersByTimeAsync(0);
  expect(calls("receipt")).toBe(4);
  answer(Response.json({ recorded: true, receipt: receipt(), attempt: { runId: "run1", nonce: body(1).envelope.payload.nonce } }));
  await vi.waitFor(() => expect(stopOutcome(owner, "run1")).toBe("recorded"));
  expect(calls("record")).toBe(1);
});

it("reads once more after a read that hung past both times", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const record = await held();
  send.mockRejectedValueOnce(new Error("lost"));
  let fail!: (e: Error) => void;
  send.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  expect(await record()).toBe("unknown");
  await vi.advanceTimersByTimeAsync(11_000);
  expect(calls("receipt")).toBe(1);
  replySaved();
  fail(new Error("stalled"));
  await vi.waitFor(() => expect(stopOutcome(owner, "run1")).toBe("recorded"));
  expect(calls("receipt")).toBe(2);
  expect(calls("record")).toBe(1);
});

it("reads nothing once the phone session has ended", async () => {
  const record = await held();
  expect(await record()).toBe("unknown");
  await vi.waitFor(() => expect(calls("receipt")).toBe(1));
  life.abort();
  rereadStop("run1");
  await settle();
  expect(calls("receipt")).toBe(1);
  expect(stopOutcome(owner, "run1")).toBe("unknown");
});

it("reads nothing after a refusal: that attempt has no record", async () => {
  const record = await held();
  reply({ error: "no" }, 403);
  expect(await record()).toBe("failed");
  rereadStop("run1");
  await settle();
  expect(calls("receipt")).toBe(0);
});

it("a second press on a used Stop cannot replace the saved outcome", async () => {
  const record = await held();
  replySaved();
  expect(await record()).toBe("recorded");
  expect(await record()).toBe("failed");
  expect(stopOutcome(owner, "run1")).toBe("recorded");
});

it("a receipt found after the run works again tells nobody", async () => {
  const record = await held();
  vi.useFakeTimers();
  const settled = vi.fn();
  expect(await record(settled)).toBe("unknown");
  noteRunStatus(owner, "run1", "CANCELLED", Date.now());
  noteRunStatus(owner, "run1", "RUNNING", Date.now() + 1);
  replySaved();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(stopOutcome(owner, "run1")).toBeNull();
  expect(settled).toHaveBeenCalledExactlyOnceWith("unknown");
});

it("an outcome is over when its run ended and works again, also for a late answer, until the next Stop", () => {
  const who = { ...owner, generation: 70 };
  noteStop(who, "run1", "unknown");
  noteRunStatus(who, "run1", "RUNNING", Date.now() + 1000);
  expect(stopOutcome(who, "run1")).toBe("unknown"); // never seen to have ended
  noteRunStatus(who, "run1", "CANCELLED");
  noteRunStatus(who, "run1", "RUNNING", Date.now() - 1000); // asked before the end was known
  noteRunStatus(who, "run1", "SOMETHING_NEW", Date.now() + 1000);
  noteRunStatus({ ...who, userId: "u9" }, "run1", "RUNNING", Date.now() + 1000);
  noteRunStatus(who, "run2", "RUNNING", Date.now() + 1000);
  expect(stopOutcome(who, "run1")).toBe("unknown");
  noteRunStatus(who, "run1", "RUNNING", Date.now() + 1000);
  expect(stopOutcome(who, "run1")).toBeNull();
  expect(noteStop(who, "run1", "recorded")).toBe(false);
  expect(stopOutcome(who, "run1")).toBeNull();
  expect(noteStop(who, "run1", "signing")).toBe(true);
  noteStop(who, "run1", "failed");
  noteRunStatus(who, "run1", "RUNNING", Date.now() + 1000);
  expect(stopOutcome(who, "run1")).toBe("failed");
});

it("shows outcomes only to the sign-in that made them", () => {
  const newer = { ...owner, userId: "u9", generation: 90 };
  noteStop({ ...owner, generation: 80 }, "run1", "recorded");
  expect(stopOutcome({ ...owner, generation: 80, token: "rotated" }, "run1")).toBe("recorded");
  expect(stopOutcome({ ...owner, generation: 80 }, "run2")).toBeNull();
  for (const other of [newer, { ...owner, generation: 81 }, { ...owner, generation: 80, tenantId: "t2" }, { ...owner, generation: 80, token: null }])
    expect(stopOutcome(other, "run1")).toBeNull();
  noteStop(newer, "run7", "signing");
  noteStop({ ...owner, generation: 80 }, "run1", "unknown"); // late answer of the earlier sign-in
  expect(stopOutcome(newer, "run7")).toBe("signing");
  expect(stopOutcome(newer, "run1")).toBeNull();
  expect(stopOutcome({ ...owner, generation: 80 }, "run1")).toBeNull();
});

it.each(SUPPORTED_LOCALES)("has its own complete copy in %s", locale => {
  const keys = ["prompt", "sign", "signing", "recorded", "failed", "unknown"].map(k => "signedStop." + k);
  setLocale("en", { persist: false });
  const english = keys.map(k => t(k));
  setLocale(locale, { persist: false });
  const copy = keys.map(k => t(k));
  setLocale("en", { persist: false });
  expect(new Set(copy).size).toBe(keys.length);
  copy.forEach((text, i) => {
    expect(text).not.toBe(keys[i]);
    if (locale !== "en") expect(text).not.toBe(english[i]);
  });
});

// The real session, key and record code over a synthetic bridge: false = no prompt was shown.
it.each([[false, true], [null, false]])("after a native %s on Stop the key and session stay: %s", async (answer, kept) => {
  const ticket = "c".repeat(32);
  const hash = "a".repeat(64);
  const ids = { deviceId: "phone:" + ticket, keyId: "key:" + ticket };
  const signature = "A".repeat(86);
  const bridge = {
    open: vi.fn<PhoneBridge["open"]>((_t, _tenant, _user, done) => done("04" + "ab".repeat(64))),
    sign: vi.fn<PhoneBridge["sign"]>((_t, _input, _title, _cancel, done) => done(signature)),
    signStop: vi.fn<NonNullable<PhoneBridge["signStop"]>>((_t, _input, _title, _cancel, done) => done(signature)),
    close: vi.fn(),
  };
  const sessions = createApprovalPhone(() => owner, () => () => {});
  try {
    reply({ handle }, 201);
    expect(await sessions.start("synthetic", life.signal)).toBe(true);
    const session = sessions.read()!;
    const foreground = vi.fn(async () => {});
    const key = await openPhoneKey(bridge, session, ticket, new AbortController().signal,
      { proof: "proof", enroll: "enroll", cancel: "cancel", stop: "stop" }, foreground);
    const port = sessions.pairing(session, key)!;
    await key.signES256(JSON.stringify(["braavo.device-possession", 1, "ES256", hash, hash, ids.deviceId, ids.keyId, hash]), life.signal);
    reply(ids);
    await port.enroll!("qr", JSON.stringify(["braavo.device-pairing", 1, "ES256", "t1", "u1", hash, ids.deviceId, ids.keyId, true]), () => true);
    expect(session.enrolled()).toBe(true);

    reply({ fields: { ...fields, ...ids } });
    await holdStop({ ...delivery, ...ids }, owner, session);
    const requests = send.mock.calls.length;
    bridge.signStop.mockImplementationOnce((_t, _input, _title, _cancel, done) => done(answer));
    const record = heldStop("run1", owner, session)!;
    expect(await record()).toBe("failed");
    expect(send).toHaveBeenCalledTimes(requests); // Nothing signed, nothing sent.
    expect(session.signal.aborted).toBe(!kept);
    expect(sessions.read()).toBe(kept ? session : null);
    expect(bridge.close).toHaveBeenCalledTimes(kept ? 0 : 1);
    const next = heldStop("run1", owner, session);
    if (!kept) return expect(next).toBeNull();
    // The next Stop the person confirms can still be signed and saved, once.
    replySaved();
    expect(await next!()).toBe("recorded");
    expect(bridge.signStop.mock.calls[0][1]).not.toBe(bridge.signStop.mock.calls[1][1]);
    expect(heldStop("run1", owner, session)).toBeNull();
  } finally { sessions.end(); }
});
