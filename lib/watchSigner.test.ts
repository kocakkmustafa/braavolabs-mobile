// MOB-12: the Watch enrolment through the real session and the real key wiring, beside the other
// operations of the same phone key.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApprovalPhone } from "./approvalPhone";
import { openPhoneKey, type PhoneBridge } from "./phoneKey";
import { StopNotAsked } from "./stopSigner";
import { enrollmentInput, WATCH_VALID_SEC } from "./watchEnrollment";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
const send = vi.fn<typeof fetch>();
beforeEach(() => { vi.useFakeTimers(); send.mockReset(); vi.stubGlobal("fetch", send); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const signature = "A".repeat(86);

it("gives the enrolled session the Watch signer and public key; only a refusal retires them", async () => {
  const owner = { token: "test-only", generation: 1, tenantId: "t", userId: "u" };
  const phone = createApprovalPhone(() => ({ ...owner }), () => () => {});
  send.mockResolvedValueOnce(Response.json({ handle: "a".repeat(64) }, { status: 201 }));
  expect(await phone.start("synthetic", new AbortController().signal)).toBe(true);
  const session = phone.read()!;
  const binding = { deviceId: "device", keyId: "key" }, publicKey = "04" + "a".repeat(128);
  const confirmWatch = vi.fn(async (input: string) => {
    if (input === "unfocused") throw new StopNotAsked("Not asked");
    return input === "watch" ? signature : Promise.reject(Error("denied"));
  });
  const port = phone.pairing(session, { ...owner, ...binding, signal: session.signal, publicKey, signES256: async () => signature, confirmWatch })!;
  await expect(session.confirmWatch!("watch", session.signal)).rejects.toThrow();
  expect(confirmWatch).not.toHaveBeenCalled();
  expect(session.publicKey!()).toBeNull();
  send.mockResolvedValueOnce(Response.json(binding));
  await port.enroll!("qr", "input", () => true);
  expect(session.publicKey!()).toBe(publicKey);
  expect(await session.confirmWatch!("watch", session.signal)).toBe(signature);
  await expect(session.confirmWatch!("unfocused", session.signal)).rejects.toBeInstanceOf(StopNotAsked);
  expect(session.signal.aborted).toBe(false);
  await expect(session.confirmWatch!("other", session.signal)).rejects.toThrow();
  expect(session.signal.aborted).toBe(true);
  expect(session.publicKey!()).toBeNull();
  await expect(session.confirmWatch!("watch", session.signal)).rejects.toThrow();
  expect(confirmWatch).toHaveBeenCalledTimes(3);
});

it("signs a Watch enrolment only through its own native operation", async () => {
  const ticket = "c".repeat(32), deviceId = "phone:" + ticket, keyId = "key:" + ticket;
  let enrolled = false;
  const life = new AbortController(), action = new AbortController();
  const operation = () => vi.fn((_id: string, _input: string, _title: string, _cancel: string, done: (value: unknown) => void) => done(signature));
  const native = {
    open: vi.fn<PhoneBridge["open"]>((_id, _tenant, _user, done) => done("04" + "a".repeat(128))),
    sign: operation(), signArtifact: operation(), signStop: operation(), signRelay: operation(), signWatch: operation(), close: vi.fn(),
  };
  const key = await openPhoneKey(native, {
    userId: "u_1", tenantId: "t_1", generation: 1, active: () => true, enrolled: () => enrolled, handle: () => null, signal: life.signal,
  }, ticket, life.signal, { proof: "proof", enroll: "enroll", cancel: "cancel", stop: "stop", relay: "relay", watch: "let the Watch decide" }, async () => {});
  const good = enrollmentInput({ tenantId: "t_1", userId: "u_1", phoneDeviceId: deviceId, phoneKeyId: keyId, watchDeviceId: "watch:" + "b".repeat(32),
    watchKeyId: "wkey:" + "d".repeat(32), publicKey: "04" + "e".repeat(128), validForSec: WATCH_VALID_SEC, expiresAtMs: Date.now() + 60_000 });
  await expect(key.confirmWatch!(good, action.signal)).rejects.toThrow(); // not enrolled
  const digest = "a".repeat(64);
  await key.signES256(JSON.stringify(["braavo.device-possession", 1, "ES256", digest, digest, deviceId, keyId, digest]), action.signal);
  await key.signES256(JSON.stringify(["braavo.device-pairing", 1, "ES256", "t_1", "u_1", digest, deviceId, keyId, true]), action.signal);
  native.sign.mockClear();
  enrolled = true;
  await expect(key.confirmWatch!(good + " ", action.signal)).rejects.toThrow();
  for (const other of Object.entries(key).filter(([name]) => name.startsWith("confirm") && name !== "confirmWatch"))
    await expect((other[1] as typeof key.confirmWatch)!(good, action.signal), other[0]).rejects.toThrow();
  expect(native.signWatch).not.toHaveBeenCalled();
  expect(await key.confirmWatch!(good, action.signal)).toBe(signature);
  expect(native.signWatch).toHaveBeenCalledExactlyOnceWith(ticket, good, "let the Watch decide", "cancel", expect.any(Function));
  for (const other of [native.sign, native.signArtifact, native.signStop, native.signRelay]) expect(other).not.toHaveBeenCalled();
});
