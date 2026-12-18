import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { createPairingIntake } from "./pairingIntake";
import { reviewPairing, type ReviewState } from "./pairingReview";
import { createApprovalPhone } from "./approvalPhone";
import { verifyRecipient } from "./approvalRecipient";
import { api } from "./api";

vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_: string, text: string) => createHash("sha256").update(text).digest("hex"),
  digest: async (_: string, bytes: Uint8Array) => Uint8Array.from(createHash("sha256").update(bytes).digest()).buffer,
}));

// Public test vector from backend #619 delegation-v1.json. No signing or key generation.
const publicKey = "04ad62c810186603ab5b9c80a50cd6e8411afe2d92227c78b7a04a2195dc93f5baac5def8b30932a018e94fdd0c6e9c42226bd61057468a230d6891d01f1eff5df";
const fingerprint = "bafa52ea561cd9d79975130a8e818c06ddf4ae3d82b108c561caf1aa11ffeb33";
const intentId = "45".repeat(32);
const qrText = "BRAAVO-PAIR|1|" + "ab".repeat(32);
const identity = { tenantId: "tenant1", userId: "user1", deviceId: "phone3", keyId: "key3", publicKey };
const challengeHash = "262f0680ca73afd9dd2d50e514ee02eb3df617d2ace1252a167a586efb6d1f2b";
const input = JSON.stringify(["braavo.device-possession", 1, "ES256", intentId, challengeHash, "phone3", "key3", fingerprint]);
vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));

const handle = "c".repeat(64);
const signature = "A".repeat(86);
const receipt = { deviceId: identity.deviceId, keyId: identity.keyId };
const proof = { approvalId: "a", runId: "r", pipelineId: "p", companyId: "c" };
const send = vi.fn<typeof fetch>();
const reply = (data: unknown, status = 200) => send.mockResolvedValueOnce(Response.json(data, { status }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function setup() {
  const owner = { userId: identity.userId, tenantId: identity.tenantId, token: "test-only", generation: 1 };
  const key = new AbortController();
  const signES256 = vi.fn(async (_input: string, _signal: AbortSignal) => signature);
  const phone = { ...identity, generation: 1, signal: key.signal, signES256 };
  let change = () => {};
  const registry = createApprovalPhone(() => ({ ...owner }), fn => { change = fn; return () => {}; });
  send.mockReset().mockRejectedValue(new Error("Unexpected"));
  vi.stubGlobal("fetch", send);
  reply({ handle }, 201);
  await registry.start("test", new AbortController().signal);
  const session = registry.read()!;
  expect(registry.pairing(session, { ...phone, tenantId: "wrong" })).toBeNull();
  const port = registry.pairing(session, phone)!;
  expect(registry.pairing(session, phone)).toBeNull();
  const intake = createPairingIntake(true);
  let now = Date.now();
  const expiresAtMs = now + 60000;
  const changed = vi.fn();
  const view = (): ReviewState => changed.mock.calls.at(-1)![0];
  const leave = reviewPairing(intake, identity, port, () => session.active(), changed, () => now);
  const recipient = () => verifyRecipient("a", owner, api, session, () => true);
  await intake.receive(qrText);
  const confirm = view().confirm!;
  async function compare() {
    reply({ intentId, expiresAtMs });
    reply({ intentId, fingerprint });
    confirm();
    await vi.waitFor(() => expect(view().fingerprint).toBe(fingerprint));
  }
  return { key, session, registry, signES256, view, confirm, recipient, compare, leave, expiresAtMs,
    switchAccount() { owner.generation++; change(); }, expire() { now = expiresAtMs; } };
}

it("keeps the original phone handle through consent, proof, explicit enrollment and recipient read", async () => {
  const f = await setup();
  expect(await f.recipient()).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  await f.compare();
  expect(await f.recipient()).toBeNull();
  expect(send).toHaveBeenCalledTimes(3);
  const finish = f.view().enroll!;
  reply(receipt);
  finish(); finish();
  await vi.waitFor(() => expect(f.view().phase).toBe("enrolled"));
  expect(f.signES256.mock.calls.map(call => call[0])).toEqual([input,
    JSON.stringify(["braavo.device-pairing", 1, "ES256", "tenant1", "user1", challengeHash, "phone3", "key3", true])]);
  reply(proof);
  expect(await f.recipient()).toEqual(proof);
  expect(send.mock.calls.slice(1).map(([url]) => String(url).split("/api/v1/")[1])).toEqual([
    "device-pairing/v1/delegation/begin", "device-pairing/v1/delegation/prove", "device-pairing/v1/enroll", "approvals/a/recipient",
  ]);
  expect(send.mock.calls.slice(1, 4).map(([, opts]) => JSON.parse(String(opts?.body)))).toEqual([
    { ...receipt, qrText, publicKey }, { intentId, signature }, { ...receipt, qrText, confirmed: true, signature },
  ]);
  for (const [, opts] of send.mock.calls.slice(1)) {
    expect(new Headers(opts?.headers).get("X-Braavo-Pairing-Handle")).toBe(handle);
    expect(new Headers(opts?.headers).get("Authorization")).toBe("Bearer test-only");
    expect(opts).toMatchObject({ cache: "no-store", redirect: "error" });
  }
  f.key.abort();
  expect(f.registry.read()).toBeNull();
  expect(await f.recipient()).toBeNull();
});

it.each(["extra", "expired", "fingerprint", "signature", "intent", "denied", "key", "device", "status", "unknown"])(
  "destroys the original session on %s", async why => {
    const f = await setup();
    if (["extra", "expired", "fingerprint", "signature", "intent"].includes(why)) {
      reply({ intentId, expiresAtMs: why === "expired" ? 1 : f.expiresAtMs, ...(why === "extra" && { extra: true }) });
      if (why === "signature") f.signES256.mockResolvedValueOnce("bad");
      reply({ intentId: why === "intent" ? handle : intentId, fingerprint: why === "fingerprint" ? handle : fingerprint });
      f.confirm();
    } else {
      await f.compare();
      reply({ ...receipt, ...(why === "key" && { keyId: "other" }), ...(why === "device" && { deviceId: "other" }),
        ...(why === "unknown" && { approved: true }) }, why === "denied" ? 403 : why === "status" ? 201 : 200);
      f.view().enroll!();
    }
    await vi.waitFor(() => expect(f.registry.read()).toBeNull());
    expect(f.registry.pairingFailed(1)).toBe(true);
    expect(f.registry.pairingFailed(2)).toBe(false);
    expect(f.session.handle()).toBeNull();
    expect(await f.recipient()).toBeNull();
    if (["signature", "extra", "expired"].includes(why)) expect(send).toHaveBeenCalledTimes(2);
  });

it.each(["cancel", "change", "expiry", "abort", "blur"])("discards late signing after %s", async why => {
  const f = await setup();
  await f.compare();
  let resolve!: (s: string) => void;
  f.signES256.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const card = f.view();
  card.enroll!();
  if (why === "cancel") f.view().cancel();
  if (why === "change") f.switchAccount();
  if (why === "expiry") f.expire();
  if (why === "abort") f.key.abort();
  if (why === "blur") f.leave();
  resolve(signature);
  await vi.waitFor(() => expect(f.session.handle()).toBeNull());
  card.enroll!();
  expect(f.registry.pairingFailed(1)).toBe(why === "expiry");
  expect(send).toHaveBeenCalledTimes(3);
  f.leave();
});

it("never enrolls a replacement session from a late HTTP response", async () => {
  const f = await setup();
  await f.compare();
  let resolve!: (r: Response) => void;
  send.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  const done = f.view().enroll!();
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(4));
  f.registry.end();
  reply({ handle: "e".repeat(64) }, 201);
  expect(await f.registry.start("test", new AbortController().signal)).toBe(true);
  resolve(Response.json(receipt));
  await done;
  expect(f.registry.read()?.enrolled()).toBe(false);
  expect(f.session.enrolled()).toBe(false);
  f.registry.end();
});
