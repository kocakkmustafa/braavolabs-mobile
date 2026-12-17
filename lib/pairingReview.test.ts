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
const challengeHash = "262f0680ca73afd9dd2d50e514ee02eb3df617d2ace1252a167a586efb6d1f2b";
const input = JSON.stringify(["braavo.device-possession", 1, "ES256", intentId, challengeHash, "phone3", "key3", fingerprint]);

function setup() {
  let active = true, now = expiresAtMs - 120000;
  const intake = createPairingIntake(true, () => now);
  const begin = vi.fn().mockResolvedValue({ intentId, expiresAtMs });
  const prove = vi.fn().mockResolvedValue({ intentId, fingerprint });
  const changed = vi.fn();
  const leave = reviewPairing(intake, identity, { begin, prove }, () => active, changed, () => now);
  const view = (): ReviewState => changed.mock.calls.at(-1)![0];
  return { view, intake, begin, prove, changed, leave, switchOwner: () => { active = false; }, resume: () => { active = true; }, expire: () => { now = expiresAtMs; } };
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

describe("EK2-01 explicit QR intake", () => {
  async function scanner(android = false) {
    const { createPairingScan, PAIRING_SCAN } = await import("./pairingScan");
    expect(PAIRING_SCAN).toBe(false);
    const f = setup();
    const paste = vi.fn(f.view().paste!);
    const update = vi.fn();
    let owner = true, foreground = true;
    const permission = vi.fn(async () => true);
    let event = (_input: unknown) => {};
    const remove = vi.fn();
    let dismiss = () => {};
    const launch = vi.fn(() => new Promise<void>(resolve => { dismiss = resolve; }));
    const scan = createPairingScan({
      android, permission, launch, subscribe(cb) { event = cb; return { remove }; },
    }, () => owner, () => foreground, paste, update);
    return { ...f, scan, paste, update, permission, launch, remove, event: (input: unknown) => event(input),
      dismiss: () => dismiss(), change: () => { owner = false; }, focus: (active: boolean) => { foreground = active; } };
  }
  it("requires manual activation, accepts the scoped link once and never confirms it", async () => {
    const f = await scanner();
    f.scan.frame(qrText);
    expect(f.permission).not.toHaveBeenCalled();
    await Promise.all([f.scan.start(), f.scan.start()]);
    expect(f.permission).toHaveBeenCalledOnce();
    const link = "braavolabs://pair/v1#" + "ab".repeat(32);
    f.scan.frame(link);
    f.scan.frame(link);
    await vi.waitFor(() => expect(f.view().phase).toBe("consent"));
    expect(f.paste).toHaveBeenCalledOnce();
    expect(f.begin).not.toHaveBeenCalled();
    expect(f.prove).not.toHaveBeenCalled();
    expect(JSON.stringify(f.update.mock.calls)).not.toContain("ab".repeat(32));
    f.leave();
  });
  it.each(["denied", "cancel", "owner", "late", "malformed", "failure"])("ignores %s", async reason => {
    const f = await scanner();
    if (reason === "denied") f.permission.mockResolvedValue(false);
    if (reason === "failure") f.permission.mockRejectedValue(new Error(qrText));
    const pending = f.scan.start();
    if (reason === "cancel") f.scan.cancel();
    if (reason === "owner") f.change();
    await pending;
    if (reason === "late") f.scan.cancel();
    f.scan.frame(reason === "malformed" ? qrText + "?x" : qrText);
    expect(f.paste).not.toHaveBeenCalled();
    expect(f.begin).not.toHaveBeenCalled();
    expect(JSON.stringify(f.update.mock.calls)).not.toContain(qrText);
    f.leave();
  });
  it.each(["camera", "permission", "android", "resume", "rollback"])("enforces elapsed time without running timers on %s", async path => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      const android = path === "android" || path === "resume";
      const f = await scanner(android);
      const start = f.scan.start();
      if (path === "permission") clock.mockReturnValue(61000);
      if (android) {
        f.focus(false);
        if (path === "android") clock.mockReturnValue(61000);
        f.event({ type: 256, raw: qrText });
        f.dismiss();
      }
      await start;
      clock.mockReturnValue(path === "rollback" ? 999 : 61000);
      f.focus(true);
      if (android) f.scan.resume();
      else f.scan.frame(qrText);
      expect(f.paste).not.toHaveBeenCalled();
      expect(f.update).toHaveBeenLastCalledWith("closed");
      f.leave();
    } finally { clock.mockRestore(); }
  });

  it.each([true, false])("resets expired waiting visits on return even if the background timer fired: %s", async fired => {
    vi.useFakeTimers();
    try {
      const f = await scanner(true);
      vi.advanceTimersByTime(90_000);
      const waiting = f.view();
      expect(waiting.resumeWaiting?.()).toBe(true);
      const pending = f.scan.start();
      f.switchOwner(); // review current() is false while the scanner covers it
      f.focus(false);
      f.expire();
      if (fired) vi.advanceTimersByTime(30_000);
      f.event({ type: 256, raw: qrText });
      f.dismiss();
      await pending;
      f.focus(true);
      f.resume();
      if (waiting.resumeWaiting?.()) f.scan.resume();
      else f.scan.cancel();
      expect(f.changed).toHaveBeenLastCalledWith(null);
      expect(f.paste).not.toHaveBeenCalled();
      expect(f.begin).not.toHaveBeenCalled();
      f.leave();
    } finally { vi.useRealTimers(); }
  });

  it("drains Android events after cancellation before allowing another owner", async () => {
    const first = await scanner(true);
    const pending = first.scan.start();
    first.scan.cancel();
    first.dismiss();
    await pending;
    const blocked = await scanner(true);
    await blocked.scan.start();
    expect(blocked.launch).not.toHaveBeenCalled();
    first.event({ type: 256, raw: qrText });
    expect(first.paste).not.toHaveBeenCalled();
    const next = await scanner(true);
    next.launch.mockRejectedValueOnce(new Error("cancelled"));
    await next.scan.start();
    expect(next.launch).toHaveBeenCalledOnce();
    expect(next.paste).not.toHaveBeenCalled();
    first.leave(); blocked.leave(); next.leave();
  });

  it.each(["return", "cancel", "owner"])("uses the Android system scanner without app camera access on %s", async reason => {
    const f = await scanner(true);
    const pending = f.scan.start();
    expect(f.permission).not.toHaveBeenCalled();
    f.focus(false);
    if (reason === "cancel") f.scan.cancel();
    if (reason === "owner") f.change();
    f.event({ type: 256, raw: qrText, data: "display only" });
    f.event({ type: 256, raw: qrText });
    f.dismiss();
    await pending;
    expect(f.paste).not.toHaveBeenCalled();
    f.focus(true);
    f.scan.resume();
    expect(f.paste).toHaveBeenCalledTimes(reason === "return" ? 1 : 0);
    expect(f.remove).toHaveBeenCalledOnce();
    expect(f.begin).not.toHaveBeenCalled();
    f.leave();
  });
});

it("keeps Android camera blocked and explains iOS scanning in every app locale", async () => {
  const { SUPPORTED_LOCALES } = await import("./localeRegistry");
  const { readFileSync } = await import("node:fs");
  const app = JSON.parse(readFileSync("app.json", "utf8")).expo;
  expect(app.android.blockedPermissions).toContain("android.permission.CAMERA");
  expect(app.android.permissions).not.toContain("android.permission.CAMERA");
  for (const locale of SUPPORTED_LOCALES) {
    const text = JSON.parse(readFileSync(app.locales[locale], "utf8")).ios.NSCameraUsageDescription;
    expect(text).toContain("Braavolabs");
    if (locale === "en") expect(text).toBe(app.ios.infoPlist.NSCameraUsageDescription);
  }
});
