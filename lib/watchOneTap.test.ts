import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createWatchGrantLedger,
  parseWatchGrant,
  watchInput,
  type WatchGrant,
} from "./watchDecision";
import {
  WATCH_LOCK_GRACE_MS,
  WATCH_SUBMIT_TIMEOUT_MS,
  createWatchOneTap,
  type OneTapDeps,
  type WatchEnvelope,
} from "./watchOneTap";

// Both flags are mocked so the path can run here; the real values are checked
// against the unmocked modules in "stays off".
const flags = vi.hoisted(() => ({ oneTap: true, decisions: true }));
vi.mock("./watchOneTapFlag", () => ({
  get WATCH_ONE_TAP() {
    return flags.oneTap;
  },
}));
vi.mock("./watchDecision", async (importOriginal) => {
  const real = await importOriginal<typeof import("./watchDecision")>();
  return {
    ...real,
    get WATCH_DECISIONS() {
      return flags.decisions;
    },
  };
});

const now = 1_800_000_000_000;
const grantId = "wg1_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const approvalId = "p16_11111111-2222-4333-8444-555555555555";
const otherGrant = "wg1_bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const otherApproval = "p16_21111111-2222-4333-8444-555555555555";
const raw = (extra: Record<string, unknown> = {}) => ({
  grantId,
  approvalId,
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
  approvalId,
  actionHash: "v1:" + "c".repeat(64),
  watchKeyId: "wkey:" + "b".repeat(32),
  decision,
  decidedAtMs: now + 1_000,
  committed: true,
  ...extra,
});
const unknownOf = (reason: string, g = grantId, a = approvalId) => ({
  status: "unknown",
  reason,
  grantId: g,
  approvalId: a,
});

function setup(over: Partial<OneTapDeps> = {}) {
  let clock = now;
  const ledger = createWatchGrantLedger();
  const askWatch = vi.fn(async (_input: string, _grant: WatchGrant): Promise<unknown> => signature);
  const submit = vi.fn(async (e: WatchEnvelope): Promise<unknown> =>
    receipt(e.payload.decision, { grantId: e.payload.grantId, approvalId: e.payload.approvalId }),
  );
  const deps: OneTapDeps = { now: () => clock, ledger, askWatch, submit, ...over };
  return {
    oneTap: createWatchOneTap(deps),
    ledger: deps.ledger,
    askWatch,
    submit: deps.submit as typeof submit,
    setNow: (t: number) => {
      clock = t;
    },
  };
}

beforeEach(() => {
  flags.oneTap = true;
  flags.decisions = true;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("EK4-05 one-tap Watch decision", () => {
  it("stays off: both real flags are false", async () => {
    const realFlag = await vi.importActual<typeof import("./watchOneTapFlag")>("./watchOneTapFlag");
    const realDecision = await vi.importActual<typeof import("./watchDecision")>("./watchDecision");
    expect(realFlag.WATCH_ONE_TAP).toBe(false);
    expect(realDecision.WATCH_DECISIONS).toBe(false);
  });

  it.each([
    [false, false],
    [true, false],
    [false, true],
  ])("refuses every tap unless both flags are on (one tap %s, decisions %s)", async (a, b) => {
    flags.oneTap = a;
    flags.decisions = b;
    const t = setup();
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual({ status: "refused", reason: "off" });
    expect(t.askWatch).not.toHaveBeenCalled();
    expect(t.submit).not.toHaveBeenCalled();
    expect(t.ledger.claim(grantId)).toBe(true); // grant untouched
  });

  it("reads the flags on every tap, not once at creation", async () => {
    const t = setup();
    flags.oneTap = false;
    expect((await t.oneTap.tap(raw(), "APPROVED")).status).toBe("refused");
    flags.oneTap = true;
    expect((await t.oneTap.tap(raw(), "APPROVED")).status).toBe("committed");
  });

  it.each(["APPROVED", "REJECTED"] as const)(
    "commits %s only with the matching committed record",
    async (decision) => {
      const t = setup();
      const result = await t.oneTap.tap(raw(), decision);
      expect(result).toEqual({
        status: "committed",
        grantId,
        approvalId,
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

  it("spends the grant before the Watch is asked", async () => {
    let spentWhenAsked: boolean | undefined;
    const t = setup();
    t.askWatch.mockImplementation(async () => {
      spentWhenAsked = !t.ledger.claim(grantId);
      return signature;
    });
    await t.oneTap.tap(raw(), "APPROVED");
    expect(spentWhenAsked).toBe(true);
  });

  it("spends the grant on the first tap: a second tap with it is refused", async () => {
    const t = setup();
    expect((await t.oneTap.tap(raw(), "APPROVED")).status).toBe("committed");
    for (const d of ["APPROVED", "REJECTED"])
      expect(await t.oneTap.tap(raw(), d)).toEqual({ status: "refused", reason: "already_used" });
    expect(t.askWatch).toHaveBeenCalledTimes(1);
    expect(t.submit).toHaveBeenCalledTimes(1);
  });

  it("refuses a second tap while one is in flight without spending its grant", async () => {
    let release: (v: unknown) => void = () => {};
    const t = setup();
    t.askWatch.mockImplementationOnce(() => new Promise((r) => (release = r)));
    const first = t.oneTap.tap(raw(), "APPROVED");
    const second = raw({ grantId: otherGrant, approvalId: otherApproval });
    expect(await t.oneTap.tap(second, "APPROVED")).toEqual({ status: "refused", reason: "busy" });
    release(signature);
    expect((await first).status).toBe("committed");
    expect(t.ledger.claim(otherGrant)).toBe(true); // the busy tap spent nothing
  });

  it("keeps an approval locked while a timed-out server request still runs", async () => {
    vi.useFakeTimers();
    let finish: (v: unknown) => void = () => {};
    const t = setup();
    t.submit.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const first = t.oneTap.tap(raw(), "APPROVED");
    await vi.advanceTimersByTimeAsync(WATCH_SUBMIT_TIMEOUT_MS);
    expect(await first).toEqual(unknownOf("timeout"));
    // A fresh grant for the same approval with the opposite decision waits.
    const fresh = raw({ grantId: otherGrant });
    expect(await t.oneTap.tap(fresh, "REJECTED")).toEqual({ status: "refused", reason: "busy" });
    expect(t.ledger.claim(otherGrant)).toBe(true);
    finish(receipt());
    await vi.advanceTimersByTimeAsync(0);
    // Once the request settled, another fresh grant can be used.
    const third = raw({ grantId: "wg1_cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee" });
    expect((await t.oneTap.tap(third, "APPROVED")).status).toBe("committed");
  });

  it("releases a hung server request's approval after the grant window plus grace", async () => {
    vi.useFakeTimers({ now });
    const t = setup({ now: () => Date.now() });
    t.submit.mockImplementationOnce(() => new Promise(() => {}));
    const first = t.oneTap.tap(raw(), "APPROVED");
    await vi.advanceTimersByTimeAsync(WATCH_SUBMIT_TIMEOUT_MS);
    expect(await first).toEqual(unknownOf("timeout"));
    await vi.advanceTimersByTimeAsync(60_000 - WATCH_SUBMIT_TIMEOUT_MS + WATCH_LOCK_GRACE_MS - 1);
    const late = () =>
      raw({
        grantId: "wg1_dddddddd-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        expiresAtMs: Date.now() + 60_000,
      });
    expect(await t.oneTap.tap(late(), "APPROVED")).toEqual({ status: "refused", reason: "busy" });
    await vi.advanceTimersByTimeAsync(1);
    expect((await t.oneTap.tap(late(), "APPROVED")).status).not.toBe("refused");
  });

  it("does not hold the approval for a Watch that never answers", async () => {
    vi.useFakeTimers({ now });
    const t = setup({ now: () => Date.now() });
    t.askWatch.mockImplementationOnce(() => new Promise(() => {}));
    const first = t.oneTap.tap(raw(), "APPROVED");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await first).toEqual(unknownOf("expired"));
    const fresh = raw({ grantId: otherGrant, expiresAtMs: Date.now() + 60_000 });
    expect((await t.oneTap.tap(fresh, "REJECTED")).status).not.toBe("refused");
    expect(t.askWatch).toHaveBeenCalledTimes(2);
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
      [{ toJSON: () => raw() }, "APPROVED", "bad_grant"],
    ];
    for (const [g, d, reason] of cases)
      expect(await t.oneTap.tap(g, d)).toEqual({ status: "refused", reason });
    expect(t.askWatch).not.toHaveBeenCalled();
    expect(t.submit).not.toHaveBeenCalled();
    expect((await t.oneTap.tap(raw(), "APPROVED")).status).toBe("committed");
  });

  it("accepts a valid grant whose random nonce happens to look phone-like", async () => {
    const t = setup();
    const nonce = "pr16_phonekey" + "N".repeat(19);
    expect((await t.oneTap.tap(raw({ nonce }), "APPROVED")).status).toBe("committed");
  });

  it.each<[string, () => Promise<unknown>]>([
    ["throws", () => Promise.reject(new Error("watch gone"))],
    ["returns nothing", async () => undefined],
    ["returns a number", async () => 42],
    ["returns a short signature", async () => "S".repeat(40)],
    ["returns phone proof", async () => "braavo.signed-approval" + "S".repeat(64)],
    ["returns an object", async () => ({ signature })],
  ])("fails closed when the Watch %s; no retry, grant stays spent", async (_name, ask) => {
    const askWatch = vi.fn(ask);
    const t = setup({ askWatch });
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual(unknownOf("no_signature"));
    expect(askWatch).toHaveBeenCalledTimes(1);
    expect(t.submit).not.toHaveBeenCalled();
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual({
      status: "refused",
      reason: "already_used",
    });
  });

  it("fails closed when the Watch does not answer inside the grant window", async () => {
    vi.useFakeTimers();
    const t = setup();
    t.askWatch.mockImplementation(() => new Promise(() => {}));
    const pending = t.oneTap.tap(raw(), "APPROVED");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await pending).toEqual(unknownOf("expired"));
    expect(t.submit).not.toHaveBeenCalled();
    expect(t.ledger.claim(grantId)).toBe(false);
  });

  it("does not ask the Watch when the window closed between parse and ask", async () => {
    let calls = 0;
    const t = setup({ now: () => (calls++ === 0 ? now : now + 60_000) });
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual(unknownOf("expired"));
    expect(t.askWatch).not.toHaveBeenCalled();
  });

  it("does not relay a signature that arrives after the grant expired", async () => {
    const t = setup();
    t.askWatch.mockImplementation(async () => {
      t.setNow(now + 60_000);
      return signature;
    });
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual(unknownOf("expired"));
    expect(t.submit).not.toHaveBeenCalled();
  });

  it("reports unknown when the server fails or is slow; no retry", async () => {
    const failing = setup({ submit: vi.fn(() => Promise.reject(new Error("503"))) });
    expect(await failing.oneTap.tap(raw(), "APPROVED")).toEqual(unknownOf("submit_failed"));
    expect(failing.submit).toHaveBeenCalledTimes(1);
    expect((await failing.oneTap.tap(raw(), "APPROVED")).status).toBe("refused");

    const throwing = setup({
      submit: () => {
        throw new Error("sync");
      },
    });
    expect(await throwing.oneTap.tap(raw(), "APPROVED")).toEqual(unknownOf("submit_failed"));

    vi.useFakeTimers();
    const slow = setup();
    slow.submit.mockImplementation(() => new Promise(() => {}));
    const pending = slow.oneTap.tap(raw(), "APPROVED");
    await vi.advanceTimersByTimeAsync(WATCH_SUBMIT_TIMEOUT_MS);
    expect(await pending).toEqual(unknownOf("timeout"));
    expect(slow.submit).toHaveBeenCalledTimes(1);
    expect(slow.ledger.claim(grantId)).toBe(false);
  });

  it.each<[string, unknown]>([
    ["the opposite decision", receipt("REJECTED")],
    ["another grant", receipt("APPROVED", { grantId: otherGrant })],
    ["another approval", receipt("APPROVED", { approvalId: otherApproval })],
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
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual(unknownOf("no_match"));
  });

  it("checks a plain copy of the receipt, not a live object", async () => {
    let reads = 0;
    const live = {
      ...receipt(),
      get receiptId() {
        return reads++ === 0
          ? "wr1_99999999-8888-4777-8666-555555555555"
          : "pr16_99999999-8888-4777-8666-555555555555";
      },
    };
    const t = setup({ submit: async () => live });
    const result = await t.oneTap.tap(raw(), "APPROVED");
    expect(result).toMatchObject({
      status: "committed",
      receiptId: "wr1_99999999-8888-4777-8666-555555555555",
    });
  });

  it("refuses without spending when the clock throws before the claim", async () => {
    const t = setup({
      now: () => {
        throw new Error("clock");
      },
    });
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual({
      status: "refused",
      reason: "internal",
    });
    expect(t.askWatch).not.toHaveBeenCalled();
    expect(t.ledger.claim(grantId)).toBe(true);
  });

  it("reports unknown with the spent grant when the clock throws after the claim", async () => {
    let calls = 0;
    const t = setup({
      now: () => {
        if (calls++ > 0) throw new Error("clock");
        return now;
      },
    });
    expect(await t.oneTap.tap(raw(), "APPROVED")).toEqual(unknownOf("internal"));
    expect(t.ledger.claim(grantId)).toBe(false);
  });
});
