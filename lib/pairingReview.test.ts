import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createPairingIntake } from "./pairingIntake";
import { reviewPairing, type ReviewState } from "./pairingReview";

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
const expiresAtMs = 1800000120000;
const identity = { tenantId: "tenant1", userId: "user1", deviceId: "phone3", keyId: "key3", publicKey };
const input = '["braavo.device-possession",1,"ES256","4545454545454545454545454545454545454545454545454545454545454545","262f0680ca73afd9dd2d50e514ee02eb3df617d2ace1252a167a586efb6d1f2b","phone3","key3","bafa52ea561cd9d79975130a8e818c06ddf4ae3d82b108c561caf1aa11ffeb33"]';

function setup() {
  let active = true, now = expiresAtMs - 120000;
  const intake = createPairingIntake(true, () => now);
  const begin = vi.fn().mockResolvedValue({ intentId, expiresAtMs });
  const prove = vi.fn().mockResolvedValue({ intentId, fingerprint });
  const changed = vi.fn();
  const leave = reviewPairing(intake, identity, { begin, prove }, () => active, changed, () => now);
  const view = (): ReviewState => changed.mock.calls.at(-1)![0];
  return { view, intake, begin, prove, changed, leave, switchOwner: () => { active = false; }, expire: () => { now = expiresAtMs; } };
}

describe("G05 phone delegation review", () => {
  it("sends no identifiers before consent and compares the full raw-key fingerprint without granting trust", async () => {
    const f = setup();
    await f.intake.receive(qrText);
    expect(f.begin).not.toHaveBeenCalled();
    const confirm = f.view().confirm!;
    confirm(); confirm();
    await vi.waitFor(() => expect(f.view().phase).toBe("compare"));
    expect(f.begin).toHaveBeenCalledExactlyOnceWith({ qrText, deviceId: "phone3", keyId: "key3", publicKey });
    expect(f.prove).toHaveBeenCalledExactlyOnceWith(intentId, input, expect.any(Function));
    expect(f.view().fingerprint).toBe(fingerprint);
    expect(f.view().confirm).toBeUndefined();
    for (const secret of [qrText, publicKey, intentId, "tenant1"]) expect(JSON.stringify(f.changed.mock.calls)).not.toContain(secret);
    f.leave();
  });

  it.each(["cancel", "owner", "expiry", "blur"])("retires consent on %s", async why => {
    const f = setup();
    await f.intake.receive(qrText);
    const confirm = f.view().confirm!;
    if (why === "cancel") f.view().cancel();
    if (why === "owner") f.switchOwner();
    if (why === "expiry") f.expire();
    if (why === "blur") f.leave();
    confirm();
    expect(f.begin).not.toHaveBeenCalled();
    f.leave();
  });

  it.each(["wrong nonce", "wrong hash", "expired", "malformed", "late cancel", "late owner"])("fails closed on %s", async why => {
    const f = setup();
    if (why === "wrong nonce") f.prove.mockResolvedValue({ intentId: fingerprint, fingerprint });
    if (why === "wrong hash") f.prove.mockResolvedValue({ intentId, fingerprint: intentId });
    if (why === "expired") f.begin.mockResolvedValue({ intentId, expiresAtMs: 1 });
    if (why === "malformed") f.begin.mockResolvedValue({ intentId: "bad", expiresAtMs });
    if (why.startsWith("late")) f.begin.mockImplementation(async () => {
      if (why === "late cancel") f.view().cancel();
      else f.switchOwner();
      return { intentId, expiresAtMs };
    });
    await f.intake.receive(qrText);
    f.view().confirm!();
    await vi.waitFor(() => expect(f.begin).toHaveBeenCalled());
    expect(f.view()?.fingerprint).toBeUndefined();
    if (!why.startsWith("wrong")) expect(f.prove).not.toHaveBeenCalled();
    if (!why.startsWith("late")) expect(f.view().phase).toBe("error");
    f.leave();
  });
});

it("invalidates late proof and its dispatch guard on cancellation", async () => {
  const f = setup();
  let finish!: () => void;
  f.prove.mockImplementation(() => new Promise(resolve => { finish = () => resolve({ intentId, fingerprint }); }));
  await f.intake.receive(qrText);
  f.view().confirm!();
  await vi.waitFor(() => expect(f.prove).toHaveBeenCalled());
  const eligible = f.prove.mock.calls[0][2];
  expect(eligible()).toBe(true);
  f.view().cancel();
  expect(eligible()).toBe(false);
  finish();
  await Promise.resolve();
  expect(f.view()).toBeNull();
});

it("accepts a complete in-app paste only in the waiting visit and still needs explicit consent", async () => {
  const f = setup();
  const paste = f.view().paste!;
  const link = "braavolabs://pair/v1#" + "ab".repeat(32);
  paste(link.slice(0, -1));
  await Promise.resolve();
  expect(f.view().phase).toBe("waiting");
  paste(link);
  await vi.waitFor(() => expect(f.view().phase).toBe("consent"));
  expect(f.view().paste).toBeUndefined();
  const confirm = f.view().confirm!;
  f.view().cancel();
  paste(link);
  confirm();
  expect(f.begin).not.toHaveBeenCalled();
  expect(f.view()).toBeNull();
});
