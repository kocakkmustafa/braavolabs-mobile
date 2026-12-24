import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { redirectSystemPath } from "../app/+native-intent";
import { createPairingIntake, PAIRING_INTAKE } from "./pairingIntake";

vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (algorithm: string, text: string) => createHash(algorithm).update(text).digest("hex"),
}));

// Synthetic backend #615 v1.json. No real device, signature or server.
const fragment = "ab".repeat(32);
const link = "braavolabs://pair/v1#" + fragment;
const qr = "BRAAVO-PAIR|1|" + fragment;
const owner = { tenantId: "tenant1", userId: "user1", deviceId: "phone1", keyId: "key1" };
const expected = '["braavo.device-pairing",1,"ES256","tenant1","user1","262f0680ca73afd9dd2d50e514ee02eb3df617d2ace1252a167a586efb6d1f2b","phone1","key1",true]';

function setup() {
  let active = true;
  let now = 100;
  const review = vi.fn();
  const consume = vi.fn();
  const intake = createPairingIntake(true, () => now);
  const leave = intake.arm(owner, () => active, review, consume);
  return { intake, review, consume, leave, change: () => { active = false; }, time: (next: number) => { now = next; } };
}

describe("G05 single-use pairing intake", () => {
  it("ships off and strips pairing fragments before native navigation", () => {
    expect(PAIRING_INTAKE).toBe(false);
    for (const path of [link, link + "?x", link.toUpperCase(), "braavolabs:///pair/v2#bad", "/pair/v1#bad"]) {
      expect(redirectSystemPath({ path, initial: true })).toBe("/");
      expect(redirectSystemPath({ path, initial: false })).toBeNull();
    }
    for (const path of ["braavolabs://pairing", "/settings", "/chat"]) {
      expect(redirectSystemPath({ path, initial: true })).toBe(path);
    }
  });

  it("keeps the GitHub answer out of the router: nowhere while the app runs, the start of the app otherwise", () => {
    for (const path of ["braavolabs://oauth/github/callback?code=test&state=x", "braavolabs:///oauth/github/callback", "/oauth/github/callback?code=test", "BRAAVOLABS://OAUTH/GITHUB/CALLBACK#x"]) {
      expect(redirectSystemPath({ path, initial: false })).toBeNull();
      expect(redirectSystemPath({ path, initial: true })).toBe("/");
    }
    for (const path of ["/oauth/github/callbacks", "/oauth/github", "/chat?next=/oauth/github/callback"]) {
      for (const initial of [true, false]) expect(redirectSystemPath({ path, initial })).toBe(path);
    }
  });

  it.each([qr, link])("requires explicit consent and matches the backend transcript %#", async input => {
    const f = setup();
    await f.intake.receive(input);
    expect(f.consume).not.toHaveBeenCalled();
    expect(f.review).toHaveBeenCalledOnce();
    const card = f.review.mock.calls[0][0];
    expect(JSON.stringify(card)).not.toContain(fragment);
    card.confirm(); card.confirm();
    await f.intake.receive(link);
    expect(f.consume).toHaveBeenCalledExactlyOnceWith(qr, expected);
  });

  it.each([null, {}, "", link + "\n", qr + " ", qr.toUpperCase(), link.toUpperCase(), link.replace("#", "?"),
    link + "#x", link.replace("/v1", "/v2"), link.replace("#", "?tenant=x#"), link.slice(0, -1), link + "1",
    link.replace("pair/", "pair@host/"), link.replace("#", "%23")])("rejects malformed transport %#", async input => {
    const f = setup();
    await f.intake.receive(input);
    expect(f.review).not.toHaveBeenCalled();
    expect(f.consume).not.toHaveBeenCalled();
  });

  it.each(["cancel", "owner", "leave", "timeout", "clock"])("retires the callback on %s", async reason => {
    const f = setup();
    await f.intake.receive(qr);
    const card = f.review.mock.calls[0][0];
    if (reason === "cancel") card.cancel();
    if (reason === "owner") f.change();
    if (reason === "leave") f.leave();
    if (reason === "timeout") f.time(120100);
    if (reason === "clock") f.time(99);
    card.confirm();
    expect(f.consume).not.toHaveBeenCalled();
  });

  it("does not reuse a digest after a new visit or show both QR and link", async () => {
    const f = setup();
    const pending = f.intake.receive(link);
    f.leave();
    await pending;
    expect(f.review).not.toHaveBeenCalled();
    const g = setup();
    await Promise.all([g.intake.receive(link), g.intake.receive(qr)]);
    expect(g.review).toHaveBeenCalledOnce();
  });
});

it("cannot arm a disabled receiver or accept an incomplete trusted identity", async () => {
  const review = vi.fn();
  const consume = vi.fn();
  for (const enabled of [false, true]) {
    const intake = createPairingIntake(enabled);
    intake.arm(enabled ? { ...owner, keyId: "" } : owner, () => true, review, consume);
    await intake.receive(link);
  }
  expect(review).not.toHaveBeenCalled();
  expect(consume).not.toHaveBeenCalled();
});

it("expires a pending review even without interaction", async () => {
  vi.useFakeTimers();
  try {
    const f = setup();
    await f.intake.receive(qr);
    vi.advanceTimersByTime(120000);
    f.review.mock.calls[0][0].confirm();
    expect(f.consume).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});
