import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWatchGrantLedger,
  parseWatchGrant,
  watchInput,
  type WatchGrant,
} from "./watchDecision";
import {
  WATCH_ONE_TAP,
  WATCH_SUBMIT_TIMEOUT_MS,
  createWatchOneTap,
  type OneTapDeps,
  type WatchEnvelope,
} from "./watchOneTap";

const now = 1_800_000_000_000;
const grantId = "wg1_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const raw = (extra: Record<string, unknown> = {}) => ({
  grantId,
  approvalId: "p16_11111111-2222-4333-8444-555555555555",
  tenantId: "t_1",
  userId: "u_1",
  watchDeviceId: "watch:" + "a".repeat(32),
  watchKeyId: "wkey:" + "b".repeat(32),
  actionHash: "v1:" + "c".repeat(64),
  nonce: "N".repeat(32),
  expiresAtMs: now + 60_000,
  ...extra,
});
const signature = "S".repeat(85) + "A";
const receipt = (decision = "APPROVED", extra: Record<string, unknown> = {}) => ({
  receiptId: "wr1_99999999-8888-4777-8666-555555555555",
  grantId,
  approvalId: "p16_11111111-2222-4333-8444-555555555555",
  actionHash: "v1:" + "c".repeat(64),
  watchKeyId: "wkey:" + "b".repeat(32),
  decision,
  decidedAtMs: now + 1_000,
  committed: true,
  ...extra,
});

function setup(over: Partial<OneTapDeps> = {}) {
  let clock = now;
  const askWatch = vi.fn(async (_input: string, _grant: WatchGrant): Promise<unknown> => signature);
  const submit = vi.fn(async (e: WatchEnvelope): Promise<unknown> => receipt(e.payload.decision));
  const deps: OneTapDeps = {
    now: () => clock,
    ledger: createWatchGrantLedger(),
    askWatch,
    submit,
    ...over,
  };
  return {
    oneTap: createWatchOneTap(deps, true),
    askWatch,
    submit,
    setNow: (t: number) => {
      clock = t;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("EK4-05 one-tap Watch decision", () => {
  it("stays off by default and touches nothing", async () => {
    expect(WATCH_ONE_TAP).toBe(false);
    const askWatch = vi.fn();
    const submit = vi.fn();
    const ledger = createWatchGrantLedger();
    const off = createWatchOneTap({ now: () => now, ledger, askWatch, submit });
    expect(await off.tap(raw(), "APPROVED")).toEqual({ status: "refused", reason: "off" });
    expect(askWatch).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(ledger.claim(grantId)).toBe(true); // grant untouched
  });

  it.each(["APPROVED", "REJECTED"] as const)(
    "commits %s only with the matching committed record",
    async (decision) => {
      const t = setup();
      const result = await t.oneTap.tap(raw(), decision);
      expect(result).toEqual({
        status: "committed",
        grantId,
        approvalId: "p16_11111111-2222-4333-8444-555555555555",
        decision,
        receiptId: "wr1_99999999-8888-4777-8666-555555555555",
      });
      expect(Object.isFrozen(result)).toBe(true);
      const grant = parseWatchGrant(raw(), now) as WatchGrant;
      expect(t.askWatch).toHaveBeenCalledTimes(1);
      expect(t.askWatch.mock.calls[0][0]).toBe(watchInput(grant, decision));
      expect(t.submit).toHaveBeenCalledTimes(1);
      const sent = t.submit.mock.calls[0][0];
      expect(sent.signature).toBe(signature);
      expect(sent.payload).toEqual({ ...raw(), decision });
    },
  );

  it("spends the grant on the first tap: a second tap with it is refused", async () => {
    const t = setup();
    expect((await t.oneTap.tap(raw(), "APPROVED")).status).toBe("committed");
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual({
      status: "refused",
      reason: "already_used",
    });
    expect(await t.oneTap.tap(raw(), "REJECTED")).toEqual({
      status: "refused",
      reason: "already_used",
    });
    expect(t.askWatch).toHaveBeenCalledTimes(1);
    expect(t.submit).toHaveBeenCalledTimes(1);
  });

  it("refuses a second tap while one is in flight without spending its grant", async () => {
    let release: (v: unknown) => void = () => {};
    let calls = 0;
    const t = setup({
      askWatch: () => (calls++ ? Promise.resolve(signature) : new Promise((r) => (release = r))),
    });
    const first = t.oneTap.tap(raw(), "APPROVED");
    const otherGrant = "wg1_bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    expect(await t.oneTap.tap(raw({ grantId: otherGrant }), "APPROVED")).toEqual({
      status: "refused",
      reason: "busy",
    });
    release(signature);
    expect((await first).status).toBe("committed");
    // The busy tap's grant was not spent.
    expect((await t.oneTap.tap(raw({ grantId: otherGrant }), "APPROVED")).status).toBe(
      "unknown", // signed and relayed; the synthetic receipt names the first grant
    );
    expect(calls).toBe(2);
  });

  it("refuses bad input before spending the grant or asking the Watch", async () => {
    const t = setup();
    const cases: [unknown, unknown, string][] = [
      [raw(), "approve", "bad_decision"],
      [raw(), undefined, "bad_decision"],
      [raw({ expiresAtMs: now }), "APPROVED", "bad_grant"],
      [raw({ expiresAtMs: now + 120_001 }), "APPROVED", "bad_grant"],
      [raw({ extra: 1 }), "APPROVED", "bad_grant"],
      [raw({ watchKeyId: "key:" + "b".repeat(32) }), "APPROVED", "phone_proof"],
      [raw({ pairingHandle: "x" }), "APPROVED", "phone_proof"],
      [raw({ phoneSignature: "x" }), "APPROVED", "phone_proof"],
      [{ ...raw(), protocol: "braavo.signed-approval" }, "APPROVED", "phone_proof"],
      ["not a grant", "APPROVED", "bad_grant"],
      [null, "APPROVED", "bad_grant"],
    ];
    for (const [g, d, reason] of cases)
      expect(await t.oneTap.tap(g, d)).toEqual({ status: "refused", reason });
    expect(t.askWatch).not.toHaveBeenCalled();
    expect(t.submit).not.toHaveBeenCalled();
    expect((await t.oneTap.tap(raw(), "APPROVED")).status).toBe("committed");
  });

  it.each<[string, () => Promise<unknown>]>([
    ["throws", () => Promise.reject(new Error("watch gone"))],
    ["returns nothing", async () => undefined],
    ["returns a number", async () => 42],
    ["returns a short signature", async () => "S".repeat(40)],
    ["returns phone proof", async () => "braavo.signed-approval" + "S".repeat(64)],
    ["returns an object", async () => ({ signature })],
  ])("fails closed when the Watch %s; grant stays spent", async (_name, ask) => {
    const t = setup({ askWatch: ask });
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual({
      status: "unknown",
      reason: "no_signature",
      grantId,
    });
    expect(t.submit).not.toHaveBeenCalled();
    expect((await t.oneTap.tap(raw(), "APPROVED")).status).toBe("refused");
  });

  it("fails closed when the Watch does not answer inside the grant window", async () => {
    vi.useFakeTimers();
    const t = setup({ askWatch: () => new Promise(() => {}) });
    const pending = t.oneTap.tap(raw(), "APPROVED");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await pending).toEqual({ status: "unknown", reason: "expired", grantId });
    expect(t.submit).not.toHaveBeenCalled();
  });

  it("does not relay a signature that arrives after the grant expired", async () => {
    const t = setup();
    t.askWatch.mockImplementation(async () => {
      t.setNow(now + 60_000);
      return signature;
    });
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual({
      status: "unknown",
      reason: "expired",
      grantId,
    });
    expect(t.submit).not.toHaveBeenCalled();
  });

  it("reports unknown when the server fails or is slow", async () => {
    const failing = setup({ submit: () => Promise.reject(new Error("503")) });
    expect(await failing.oneTap.tap(raw(), "APPROVED")).toEqual({
      status: "unknown",
      reason: "submit_failed",
      grantId,
    });
    const throwing = setup({
      submit: () => {
        throw new Error("sync");
      },
    });
    expect((await throwing.oneTap.tap(raw(), "APPROVED")).status).toBe("unknown");

    vi.useFakeTimers();
    const slow = setup({ submit: () => new Promise(() => {}) });
    const pending = slow.oneTap.tap(raw(), "APPROVED");
    await vi.advanceTimersByTimeAsync(WATCH_SUBMIT_TIMEOUT_MS);
    expect(await pending).toEqual({ status: "unknown", reason: "timeout", grantId });
  });

  it.each<[string, unknown]>([
    ["the opposite decision", receipt("REJECTED")],
    ["another grant", receipt("APPROVED", { grantId: "wg1_bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee" })],
    [
      "another approval",
      receipt("APPROVED", { approvalId: "p16_21111111-2222-4333-8444-555555555555" }),
    ],
    ["another action", receipt("APPROVED", { actionHash: "v1:" + "d".repeat(64) })],
    ["another Watch key", receipt("APPROVED", { watchKeyId: "wkey:" + "e".repeat(32) })],
    ["not committed", receipt("APPROVED", { committed: false })],
    ["a late decision", receipt("APPROVED", { decidedAtMs: now + 60_000 })],
    ["an extra field", receipt("APPROVED", { phoneReceipt: "x" })],
    [
      "a phone receipt id",
      receipt("APPROVED", { receiptId: "pr16_99999999-8888-4777-8666-555555555555" }),
    ],
    ["a bare acknowledgement", { ok: true }],
    ["nothing", undefined],
  ])("never counts a record with %s", async (_name, answer) => {
    const t = setup({ submit: async () => answer });
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual({
      status: "unknown",
      reason: "no_match",
      grantId,
    });
  });

  it("fails closed when the injected clock throws", async () => {
    const t = setup({
      now: () => {
        throw new Error("clock");
      },
    });
    const result = await t.oneTap.tap(raw(), "APPROVED");
    expect(result.status).toBe("unknown");
    expect(t.askWatch).not.toHaveBeenCalled();
  });
});
