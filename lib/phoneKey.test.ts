import { expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { decisionTail, openPhoneKey, type PhoneBridge } from "./phoneKey";
import { StopNotAsked } from "./stopSigner";

it("signs the artifact-review.v1 payload only through the dedicated native operation", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const signArtifact = vi.fn<NonNullable<PhoneBridge["signArtifact"]>>((_id, _input, _title, _cancel, done) => done(raw));
  const key = await openPhoneKey({ ...f.native, signArtifact }, {
    userId: "user", tenantId: "tenant", generation: 1, active: () => !f.session.signal.aborted,
    enrolled: () => enrolled, handle: () => null, signal: f.session.signal,
  }, ticket, f.life.signal, { proof: "proof", enroll: "enroll", cancel: "cancel" }, f.foreground);
  const uuid = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";
  const revision = "f15ab62e-61a3-4c12-bb98-fabe76766feb";
  const artifact = (run: string, approval = uuid, decision = "APPROVED") => JSON.stringify(["braavo.signed-approval", 1, "ES256",
    "tenant", "user", ...binding, "origin", run, approval, revision, "v1:" + digest, ticket, 1797590000000, decision]);
  const id = "a".repeat(36);
  const paired = JSON.stringify(["braavo.signed-approval", 1, "ES256", "tenant", "user", ...binding,
    "owner", "pr16_" + id, "p16_" + id, id, "v1:" + digest, ticket, 1797590000000, "APPROVED"]);
  await expect(key.confirmArtifact!(artifact("run"), f.action.signal)).rejects.toThrow();
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  for (const bad of [paired, artifact("pr16_" + id), artifact("pex_" + uuid), artifact("pex_" + uuid, "p16_" + uuid), artifact("run", "p16_" + id), artifact("run", uuid.toUpperCase()),
    artifact("run").replace("user", "other"), artifact("run").replace("key:", "kez:"), artifact("run", uuid, "INPUT"), artifact("run") + " "])
    await expect(key.confirmArtifact!(bad, f.action.signal)).rejects.toThrow();
  for (const bad of [artifact("run"), artifact("pr16_" + uuid), artifact("pex_" + uuid)])
    await expect(key.confirmDecision!(bad, f.action.signal)).rejects.toThrow();
  expect(await key.confirmArtifact!(artifact("run"), f.action.signal)).toBe(raw);
  expect(await key.confirmArtifact!(artifact("run", uuid, "REJECTED"), f.action.signal)).toBe(raw);
  expect(signArtifact.mock.calls.map(call => call.slice(0, 3))).toEqual([
    [ticket, artifact("run"), "Approve plan or spec"], [ticket, artifact("run", uuid, "REJECTED"), "Reject plan or spec"]]);
  expect(f.native.sign).toHaveBeenCalledTimes(2);
  // #213 still signs only its own shape, through the original operation.
  expect(await key.confirmDecision!(paired, f.action.signal)).toBe(raw);
  expect(signArtifact).toHaveBeenCalledTimes(2);
  f.session.abort();
  await expect(key.confirmArtifact!(artifact("run"), f.action.signal)).rejects.toThrow();
});

// ONY-01: an execution grant hangs on the server's own approval run (pex_), never on the working run.
it("signs the decision of an execution grant and names it as an approval, not as a review", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const key = await openPhoneKey(f.native, {
    userId: "user", tenantId: "tenant", generation: 1, active: () => !f.session.signal.aborted,
    enrolled: () => enrolled, handle: () => null, signal: f.session.signal,
  }, ticket, f.life.signal, { proof: "proof", enroll: "enroll", cancel: "cancel", approve: "allow", reject: "refuse" }, f.foreground);
  const id = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";
  const input = (run: string, decision = "APPROVED") => JSON.stringify(["braavo.signed-approval", 1, "ES256", "tenant", "user", ...binding,
    "origin", run, "p16_" + id, id, "v1:" + digest, ticket, 1797590000000, decision]);
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  f.native.sign.mockClear();
  for (const bad of ["run_exec_1", id, "pex_short", "pexx_" + id, "PEX_" + id, "xpex_" + id])
    await expect(key.confirmDecision!(input(bad), f.action.signal)).rejects.toThrow();
  expect(f.native.sign).not.toHaveBeenCalled();
  for (const [run, choice] of [["pex_", "APPROVED"], ["pex_", "REJECTED"], ["pr16_", "APPROVED"], ["pr16_", "REJECTED"]])
    expect(await key.confirmDecision!(input(run + id, choice), f.action.signal)).toBe(raw);
  expect(f.native.sign.mock.calls.map(call => call[2])).toEqual(["allow", "refuse", "Approve review only", "Reject review"]);
});

it("keeps the decision pattern identical on both platforms", () => {
  const body = decisionTail.source.slice(1, -1);
  const read = (file: string) => readFileSync(new URL("../native/phone-key/" + file, import.meta.url), "utf8");
  const swift = read("PhoneKey.swift");
  expect(swift.slice(swift.indexOf("func sign(")).match(/wholeMatch\(of: #\/(.*?)\/#\)/)?.[1]).toBe(body);
  const java = read("PhoneKeyPackage.java").match(/\.matches\("(.*pr16.*)"\);/);
  expect(java?.[1].replace(/\\(["\\])/g, "$1")).toBe(body);
});

it("denies artifact signing when the native module lacks the dedicated operation", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const key = await f.open();
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  const input = JSON.stringify(["braavo.signed-approval", 1, "ES256", "tenant", "user", ...binding, "origin", "run",
    "403e6e5c-9ad6-46e2-b643-6f244f89bb32", "f15ab62e-61a3-4c12-bb98-fabe76766feb", "v1:" + digest, ticket, 1797590000000, "APPROVED"]);
  await expect(key.confirmArtifact!(input, f.action.signal)).rejects.toThrow();
  expect(f.native.sign).toHaveBeenCalledTimes(2);
});

it("signs braavo.signed-stop only through its own native operation", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const signStop = vi.fn<NonNullable<PhoneBridge["signStop"]>>((_id, _input, _title, _cancel, done) => done(raw));
  const open = (bridge: PhoneBridge, stop?: string) => openPhoneKey(bridge, {
    userId: "user", tenantId: "tenant", generation: 1, active: () => !f.session.signal.aborted,
    enrolled: () => enrolled, handle: () => null, signal: f.session.signal,
  }, ticket, f.life.signal, { proof: "proof", enroll: "enroll", cancel: "cancel", stop }, f.foreground);
  const input = (expires = Date.now() + 60000, ...tail: string[]) => JSON.stringify(["braavo.signed-stop", 1, "ES256", "tenant", "user", ...binding,
    "origin", "run", "relay", ticket, expires, ...tail]);
  const key = await open({ ...f.native, signStop }, "stop title");
  await expect(key.confirmStop!(input(), f.action.signal)).rejects.toThrow(); // not enrolled
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  for (const bad of [input(Date.now() + 121000), input(Date.now() - 1), input(Date.now() + 60000, "APPROVED"), input().replace("user", "other"),
    input().replace("signed-stop", "signed-approval"), input() + " "])
    await expect(key.confirmStop!(bad, f.action.signal)).rejects.toThrow();
  await expect(key.confirmDecision!(input(), f.action.signal)).rejects.toThrow();
  await expect(key.confirmArtifact!(input(), f.action.signal)).rejects.toThrow();
  expect(signStop).not.toHaveBeenCalled();
  const good = input();
  expect(await key.confirmStop!(good, f.action.signal)).toBe(raw);
  expect(signStop).toHaveBeenCalledExactlyOnceWith(ticket, good, "stop title", "cancel", expect.any(Function));
  expect(f.native.sign).toHaveBeenCalledTimes(2);
});

it("vouches for the lasting key only through its own native operation", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const signInstallation = vi.fn<NonNullable<PhoneBridge["signInstallation"]>>((_id, _input, _title, _cancel, done) => done(raw));
  const open = (bridge: PhoneBridge) => openPhoneKey(bridge, {
    userId: "user", tenantId: "tenant", generation: 1, active: () => !f.session.signal.aborted,
    enrolled: () => enrolled, handle: () => null, signal: f.session.signal,
  }, ticket, f.life.signal, { proof: "proof", enroll: "enroll", cancel: "cancel" }, f.foreground);
  const input = (user = "user", at = Date.now()) => JSON.stringify(["braavo.phone-installation", 1, "ES256", "tenant", user, ...binding,
    "6bdf77a9-e2f5-8ac0-806a-02fe6ab9e322", "403e6e5c-9ad6-46e2-b643-6f244f89bb32", pub, at]);
  const key = await open({ ...f.native, signInstallation });
  await expect(key.confirmInstallation!(input(), "vouch", f.action.signal)).rejects.toThrow(); // not enrolled
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  for (const bad of [input("other"), input("user", Date.now() - 31000), input().replace("phone-installation", "signed-approval"), input() + " "])
    await expect(key.confirmInstallation!(bad, "vouch", f.action.signal)).rejects.toThrow();
  for (const other of [key.confirmDecision!, key.confirmArtifact!, key.confirmStop!])
    await expect(other(input(), f.action.signal)).rejects.toThrow();
  expect(signInstallation).not.toHaveBeenCalled();
  const good = input();
  expect(await key.confirmInstallation!(good, "vouch", f.action.signal)).toBe(raw);
  expect(signInstallation).toHaveBeenCalledExactlyOnceWith(ticket, good, "vouch", "cancel", expect.any(Function));
  signInstallation.mockImplementationOnce((_id, _input, _title, _cancel, done) => done(false));
  await expect(key.confirmInstallation!(input(), "vouch", f.action.signal)).rejects.toBeInstanceOf(StopNotAsked);
  expect(f.native.sign).toHaveBeenCalledTimes(2);
});

it("denies Stop signing when the native module lacks the dedicated operation", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const key = await f.open();
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  await expect(key.confirmStop!(JSON.stringify(["braavo.signed-stop", 1, "ES256", "tenant", "user", ...binding,
    "origin", "run", "relay", ticket, Date.now() + 60000]), f.action.signal)).rejects.toThrow();
  expect(f.native.sign).toHaveBeenCalledTimes(2);
});

it("signs an ordered review only through its own native operation, and names what is asked", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const signOrdered = vi.fn<NonNullable<PhoneBridge["signOrdered"]>>((_id, _input, _title, _cancel, done) => done(raw));
  const key = await openPhoneKey({ ...f.native, signOrdered }, {
    userId: "user", tenantId: "tenant", generation: 1, active: () => !f.session.signal.aborted,
    enrolled: () => enrolled, handle: () => null, signal: f.session.signal,
  }, ticket, f.life.signal, { proof: "proof", enroll: "enroll", cancel: "cancel", approve: "allow", reject: "refuse" }, f.foreground);
  await expect(key.confirmOrdered!(review(), f.action.signal)).rejects.toThrow(); // not enrolled
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  for (const bad of [review("INPUT"), review("APPROVED", reviewId), review("APPROVED", "p16_" + reviewId), review().replace("user", "other"), review() + " "])
    await expect(key.confirmOrdered!(bad, f.action.signal)).rejects.toThrow();
  await expect(key.confirmDecision!(review(), f.action.signal)).rejects.toThrow();
  await expect(key.confirmArtifact!(review(), f.action.signal)).rejects.toThrow();
  expect(signOrdered).not.toHaveBeenCalled();
  expect(await key.confirmOrdered!(review(), f.action.signal)).toBe(raw);
  expect(await key.confirmOrdered!(review("REJECTED"), f.action.signal)).toBe(raw);
  expect(signOrdered.mock.calls.map(call => call.slice(0, 4))).toEqual([[ticket, review(), "allow", "cancel"], [ticket, review("REJECTED"), "refuse", "cancel"]]);
  expect(f.native.sign).toHaveBeenCalledTimes(2);
});

it("denies an ordered review when the native module lacks the dedicated operation", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const key = await f.open();
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  await expect(key.confirmOrdered!(review(), f.action.signal)).rejects.toThrow();
  expect(f.native.sign).toHaveBeenCalledTimes(2);
});

const reviewId = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";
const review = (decision = "APPROVED", approval = "ordered-review:" + reviewId) => JSON.stringify(["braavo.signed-approval", 1, "ES256", "tenant", "user", ...binding,
  "origin", "run", approval, "step:0:0", "v1:" + digest, reviewId.replace(/-/g, ""), 1797590000000, decision]);

it("signs the agreement of a sealed relay session only through its own native operation", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const signRelay = vi.fn<NonNullable<PhoneBridge["signRelay"]>>((_id, _input, _title, _cancel, done) => done(raw));
  const signOrdered = vi.fn<NonNullable<PhoneBridge["signOrdered"]>>((_id, _input, _title, _cancel, done) => done(raw));
  const key = await openPhoneKey({ ...f.native, signRelay, signOrdered }, {
    userId: "user", tenantId: "tenant", generation: 1, active: () => !f.session.signal.aborted,
    enrolled: () => enrolled, handle: () => null, signal: f.session.signal,
  }, ticket, f.life.signal, { proof: "proof", enroll: "enroll", cancel: "cancel", stop: "stop", relay: "open title" }, f.foreground);
  const good = `braavo.relay.agreement.v1\ndevice.${binding.join(".")}\n${"A".repeat(43)}\nsess_1\n7`;
  await expect(key.confirmRelay!(good, f.action.signal)).rejects.toThrow(); // not enrolled
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  enrolled = true;
  for (const bad of [good + "\n", good.replace(ticket, "d".repeat(32)), enroll]) await expect(key.confirmRelay!(bad, f.action.signal)).rejects.toThrow();
  for (const other of [key.confirmStop!, key.confirmDecision!, key.confirmArtifact!, key.confirmOrdered!]) await expect(other(good, f.action.signal)).rejects.toThrow();
  await expect(key.confirmRelay!(review(), f.action.signal)).rejects.toThrow();
  expect(signRelay).not.toHaveBeenCalled();
  expect(signOrdered).not.toHaveBeenCalled();
  expect(await key.confirmRelay!(good, f.action.signal)).toBe(raw);
  expect(signRelay).toHaveBeenCalledExactlyOnceWith(ticket, good, "open title", "cancel", expect.any(Function));
  expect(f.native.sign).toHaveBeenCalledTimes(2);
});

const ticket = "c".repeat(32);
const pub = "04" + "ab".repeat(64);
const digest = "a".repeat(64);
const raw = "A".repeat(86);
const binding = ["phone:" + ticket, "key:" + ticket];
const proof = JSON.stringify(["braavo.device-possession", 1, "ES256", digest, digest, ...binding, digest]);
const enroll = JSON.stringify(["braavo.device-pairing", 1, "ES256", "tenant", "user", digest, ...binding, true]);

function setup(enrolled = () => false) {
  const session = new AbortController(), life = new AbortController(), action = new AbortController();
  const native = {
    open: vi.fn<PhoneBridge["open"]>((_id, _t, _u, done) => done(pub)),
    sign: vi.fn<PhoneBridge["sign"]>((_id, _input, _title, _cancel, done) => done(raw)),
    close: vi.fn(),
  };
  const foreground = vi.fn(async () => {});
  const open = () => openPhoneKey(native, {
    userId: "user", tenantId: "tenant", generation: 1, active: () => !session.signal.aborted,
    enrolled, handle: () => { throw Error("must never access"); }, signal: session.signal,
  }, ticket, life.signal, { proof: "proof", enroll: "enroll", cancel: "cancel" }, foreground);
  return { session, life, action, native, open, foreground };
}

it("binds exactly two ordered, independently prompted transcripts", async () => {
  const f = setup();
  const phone = await f.open();
  expect(f.native.open).toHaveBeenCalledWith(ticket, "tenant", "user", expect.any(Function));
  const sign = (input: string) => phone.signES256(input, f.action.signal);
  for (const invalid of [enroll, "arbitrary", proof.replace(ticket, "dead"), proof + " "])
    await expect(sign(invalid)).rejects.toThrow();
  expect(f.native.sign).not.toHaveBeenCalled();
  const pending = sign(proof);
  expect(phone.authenticating()).toBe(true);
  await expect(sign(enroll)).rejects.toThrow();
  expect(await pending).toBe(raw);
  for (const invalid of [proof, enroll.replace("user", "other"), enroll.replace(digest, "b".repeat(64)), enroll.replace("true", "false")])
    await expect(sign(invalid)).rejects.toThrow();
  expect(await sign(enroll)).toBe(raw);
  await expect(sign(enroll)).rejects.toThrow();
  expect(f.native.sign.mock.calls.map(call => call.slice(0, 4))).toEqual([
    [ticket, proof, "proof", "cancel"], [ticket, enroll, "enroll", "cancel"],
  ]);
  f.session.abort();
  expect(f.native.close).toHaveBeenCalledWith(ticket);
});

it.each(["session", "life", "action"] as const)("drops late authenticated callback on %s cancellation", async which => {
  const f = setup();
  const phone = await f.open();
  f.native.sign.mockImplementationOnce(() => {});
  const pending = phone.signES256(proof, f.action.signal);
  f[which].abort();
  f.native.sign.mock.calls[0][4](raw);
  await expect(pending).rejects.toThrow();
  expect(f.native.close).toHaveBeenCalledWith(ticket);
  expect(phone.authenticating()).toBe(false);
});

it.each([null, {}, "", "04", pub.toUpperCase()])("rejects unavailable or malformed native key %j", async value => {
  const f = setup();
  f.native.open.mockImplementationOnce((_id, _t, _u, done) => done(value));
  await expect(f.open()).rejects.toThrow();
  expect(f.native.sign).not.toHaveBeenCalled();
  expect(f.native.close).toHaveBeenCalled();
});

it.each([null, {}, "bad", raw + "="])("retires after authentication denial or malformed proof %j", async value => {
  const f = setup();
  const phone = await f.open();
  f.native.sign.mockImplementationOnce((_id, _input, _title, _cancel, done) => done(value));
  await expect(phone.signES256(proof, f.action.signal)).rejects.toThrow();
  await expect(phone.signES256(enroll, f.action.signal)).rejects.toThrow();
  expect(f.native.sign).toHaveBeenCalledTimes(1);
});

it("drops a signature if the session ends while waiting for foreground", async () => {
  const f = setup();
  f.foreground.mockImplementationOnce(async () => f.session.abort());
  await expect((await f.open()).signES256(proof, f.action.signal)).rejects.toThrow();
});

it("holds an inactive Face ID refusal until the app resumes", async () => {
  const f = setup();
  let resume!: () => void;
  f.foreground.mockImplementationOnce(() => new Promise<void>(resolve => { resume = resolve; }));
  f.native.sign.mockImplementationOnce((_id, _input, _title, _cancel, done) => done(null));
  const key = await f.open();
  const pending = key.signES256(proof, f.action.signal);
  await vi.waitFor(() => expect(f.foreground).toHaveBeenCalledTimes(1));
  expect(key.authenticating()).toBe(true);
  expect(f.native.close).not.toHaveBeenCalled();
  resume();
  await expect(pending).rejects.toThrow();
  expect(key.authenticating()).toBe(false);
  expect(f.native.close).toHaveBeenCalledWith(ticket);
});

it("permits only one optional destination proof for the original intent before enrollment", async () => {
  const f = setup();
  const phone = await f.open();
  const sign = (input: string) => phone.signES256(input, f.action.signal);
  const destination = JSON.stringify(["braavo.push-destination", 1, "ES256", digest, ...binding, digest, digest]);
  await expect(sign(destination)).rejects.toThrow();
  await sign(proof);
  for (const value of [destination.replace(digest, "b".repeat(64)), destination.replace(ticket, "other"), destination + " "])
    await expect(sign(value)).rejects.toThrow();
  expect(await sign(destination)).toBe(raw);
  await expect(sign(destination)).rejects.toThrow();
  expect(await sign(enroll)).toBe(raw);
  await expect(sign(destination)).rejects.toThrow();
  expect(f.native.sign).toHaveBeenCalledTimes(3);
});

it("retains only the scoped decision operation until session abort", async () => {
  let enrolled = false;
  const f = setup(() => enrolled);
  const key = await f.open();
  const id = "a".repeat(36);
  const input = JSON.stringify(["braavo.signed-approval", 1, "ES256", "tenant", "user", ...binding,
    "owner", "pr16_" + id, "p16_" + id, id, "v1:" + digest, ticket, Date.now() + 10000, "REJECTED"]);
  const sign = (text: string) => key.confirmDecision!(text, f.action.signal);
  await key.signES256(proof, f.action.signal);
  await key.signES256(enroll, f.action.signal);
  await expect(sign(input)).rejects.toThrow();
  enrolled = true;
  f.life.abort();
  for (const bad of [input.replace("user", "other"), input.replace(ticket, "foreign"), enroll, input + " "])
    await expect(sign(bad)).rejects.toThrow();
  expect(await sign(input)).toBe(raw);
  f.session.abort();
  await expect(sign(input)).rejects.toThrow();
  expect(f.native.close).toHaveBeenCalledWith(ticket);
});
