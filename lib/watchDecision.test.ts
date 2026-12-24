import { describe, expect, it } from "vitest";
import { generateKeyPairSync, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { artifactPrefix, isArtifactInput } from "./artifactSigner";
import {
  WATCH_DECISIONS,
  WATCH_GRANT_MAX_MS,
  committedWatchDecision,
  createWatchGrantLedger,
  isPhoneProof,
  isWatchInput,
  parseWatchGrant,
  watchEnvelope,
  watchInput,
  watchPrefix,
  watchTailSource,
  scopeIdSource,
  type WatchGrant,
} from "./watchDecision";

const now = 1_800_000_000_000;
const raw = () => ({
  grantId: "wg1_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  approvalId: "p16_11111111-2222-4333-8444-555555555555",
  tenantId: "t_1",
  userId: "u_1",
  watchDeviceId: "watch:" + "a".repeat(32),
  watchKeyId: "wkey:" + "b".repeat(32),
  actionHash: "v1:" + "c".repeat(64),
  nonce: "N".repeat(32),
  expiresAtMs: now + 60_000,
});
const grant = () => parseWatchGrant(raw(), now) as WatchGrant;
const prefixToPhone = (prefix: string) =>
  artifactPrefix(
    ...(JSON.parse(prefix.slice(0, -1) + "]").slice(3) as [string, string, string, string]),
  );
const swift = readFileSync(join(__dirname, "../native/watch-status/WatchDecision.swift"), "utf8");

describe("MOB-12 Watch decision contract", () => {
  it("stays off", () => {
    expect(WATCH_DECISIONS).toBe(false);
  });

  it("keeps the Swift signer pattern identical to the JS pattern", () => {
    const tail = swift.match(/wholeMatch\(of: #\/("wg1_.*?)\/#\)/);
    expect(tail?.[1]).toBe(watchTailSource);
    expect(swift).toContain('"[\\"braavo.watch-decision\\",1,\\"ES256\\",');
    expect(swift).toContain("#/watch:[a-f0-9]{32}/#");
    expect(swift).toContain("#/wkey:[a-f0-9]{32}/#");
    expect(swift).not.toContain('braavo.signed-approval\\"');
    // Same tenant/user rule, window and length limit on both sides.
    expect(swift).toContain("$0.wholeMatch(of: #/" + scopeIdSource + "/#)");
    expect(swift).toContain(
      "maxWindowMs: Int64 = " + WATCH_GRANT_MAX_MS.toLocaleString("en").replace(",", "_"),
    );
    expect(swift).toContain("bytes.count <= 1024");
    // Four for a decision, two for the iPhone ids of a possession text.
    expect(swift.match(/wholeMatch\(of:/g)).toHaveLength(6);
    expect(swift).not.toContain("firstMatch");
  });

  it("accepts one exact grant and refuses extras, phone ids and bad windows", () => {
    expect(grant()).toEqual(raw());
    expect(Object.isFrozen(grant())).toBe(true);
    for (const extra of [
      { handle: "x" },
      { signature: "x" },
      { phoneKeyId: "key:1" },
      { decision: "APPROVED" },
    ])
      expect(parseWatchGrant({ ...raw(), ...extra }, now)).toBeNull();
    const { nonce: _n, ...missing } = raw();
    expect(parseWatchGrant(missing, now)).toBeNull();
    for (const bad of [
      { watchDeviceId: "phone:" + "a".repeat(32) },
      { watchKeyId: "key:" + "b".repeat(32) },
      { watchKeyId: "wkey:" + "B".repeat(32) },
      { grantId: "pr16_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" },
      { approvalId: "pr16_11111111-2222-4333-8444-555555555555" },
      { actionHash: "v2:" + "c".repeat(64) },
      { nonce: "N".repeat(31) },
      { expiresAtMs: now },
      { expiresAtMs: now + WATCH_GRANT_MAX_MS + 1 },
      { expiresAtMs: String(now + 1000) },
      { tenantId: "t 1" },
      { userId: "" },
    ])
      expect(parseWatchGrant({ ...raw(), ...bad }, now)).toBeNull();
    expect(
      parseWatchGrant({ ...raw(), expiresAtMs: now + WATCH_GRANT_MAX_MS }, now),
    ).not.toBeNull();
    expect(parseWatchGrant(raw(), Number.NaN)).toBeNull();
    expect(parseWatchGrant(Object.assign(Object.create({ x: 1 }), raw()), now)).toBeNull();
    expect(parseWatchGrant([raw()], now)).toBeNull();
    for (const ns of ["phone:u", "key:u", "watch:u", "wkey:u"]) {
      expect(parseWatchGrant({ ...raw(), userId: ns }, now)).toBeNull();
      expect(parseWatchGrant({ ...raw(), tenantId: ns }, now)).toBeNull();
    }
    const hidden = raw() as Record<string, unknown>;
    delete hidden.nonce;
    Object.defineProperty(hidden, "nonce", { value: "N".repeat(32), enumerable: false });
    hidden.handle = "x";
    expect(parseWatchGrant(hidden, now)).toBeNull();
    const getter = raw() as Record<string, unknown>;
    delete getter.nonce;
    Object.defineProperty(getter, "nonce", { get: () => "N".repeat(32), enumerable: true });
    expect(parseWatchGrant(getter, now)).toBeNull();
  });

  it("builds the exact Watch input, disjoint from the phone signer", () => {
    const g = grant();
    const input = watchInput(g, "APPROVED")!;
    expect(input).toBe(
      JSON.stringify([
        "braavo.watch-decision",
        1,
        "ES256",
        "t_1",
        "u_1",
        g.watchDeviceId,
        g.watchKeyId,
        g.grantId,
        g.approvalId,
        g.actionHash,
        g.nonce,
        g.expiresAtMs,
        "APPROVED",
      ]),
    );
    const prefix = watchPrefix(g.tenantId, g.userId, g.watchDeviceId, g.watchKeyId)!;
    expect(isWatchInput(input, prefix)).toBe(true);
    expect(isWatchInput(input + " ", prefix)).toBe(false);
    expect(isWatchInput(input.replace("APPROVED", "MAYBE"), prefix)).toBe(false);
    expect(watchInput(g, "MAYBE" as never)).toBeNull();
    // Phone signers never accept the Watch input, and the Watch never accepts phone input.
    const phonePrefix = artifactPrefix("t_1", "u_1", g.watchDeviceId, g.watchKeyId);
    expect(isArtifactInput(input, phonePrefix)).toBe(false);
    expect(
      isWatchInput(input.replace("braavo.watch-decision", "braavo.signed-approval"), prefix),
    ).toBe(false);
    expect(watchPrefix("t_1", "u_1", "phone:x", g.watchKeyId)).toBeNull();
    expect(isPhoneProof(input)).toBe(false);
    // A real phone artifact tail under the Watch prefix is refused.
    const artifactTail = JSON.stringify([
      "s_1",
      "r_1",
      "11111111-2222-4333-8444-555555555555",
      "11111111-2222-4333-8444-555555555556",
      g.actionHash,
      g.nonce,
      g.expiresAtMs,
      "APPROVED",
    ]).slice(1);
    expect(isArtifactInput(prefixToPhone(prefix) + artifactTail, prefixToPhone(prefix))).toBe(true);
    expect(isWatchInput(prefix + artifactTail, prefix)).toBe(false);
  });

  it("relays exactly the Watch fields; the server, not the phone, verifies the key", () => {
    const smuggled = { ...grant(), pairingHandle: "a".repeat(64) } as WatchGrant;
    const env = watchEnvelope(smuggled, "APPROVED", "A".repeat(86))!;
    expect(Object.keys(env.payload)).not.toContain("pairingHandle");
    expect(isPhoneProof(env)).toBe(false);
  });

  it("builds an envelope whose signature verifies over the exact Watch input", () => {
    const g = grant();
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const input = watchInput(g, "REJECTED")!;
    const signature = sign("sha256", Buffer.from(input), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    const envelope = watchEnvelope(g, "REJECTED", signature)!;
    expect(envelope).toEqual({
      protocol: "braavo.watch-decision",
      version: 1,
      algorithm: "ES256",
      payload: { ...g, decision: "REJECTED" },
      signature,
    });
    expect(isPhoneProof(envelope)).toBe(false);
    const p = envelope.payload;
    const signed = JSON.stringify([
      "braavo.watch-decision",
      1,
      "ES256",
      p.tenantId,
      p.userId,
      p.watchDeviceId,
      p.watchKeyId,
      p.grantId,
      p.approvalId,
      p.actionHash,
      p.nonce,
      p.expiresAtMs,
      p.decision,
    ]);
    expect(signed).toBe(input);
    expect(
      verify(
        "sha256",
        Buffer.from(signed),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ),
    ).toBe(true);
    expect(watchEnvelope(g, "REJECTED", signature.slice(1))).toBeNull();
    expect(watchEnvelope(g, "REJECTED", signature + "A")).toBeNull();
  });

  it("recognizes phone proof so it is never forwarded to or accepted from the Watch", () => {
    for (const proof of [
      '["braavo.signed-approval",1,"ES256","t","u","phone:x","key:x"]',
      { protocol: "braavo.signed-approval", payload: {}, signature: "s" },
      { decision: "APPROVED", confirmed: true, envelope: {} },
      { "X-Braavo-Pairing-Handle": "a".repeat(64) },
      { handle: "h" },
      { pairing_handle: "h" },
      { PAIRING_HANDLE: "h" },
      { phoneSignature: "s" },
      { phone_receipt: {} },
      { runId: "pr16_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" },
      '["braavo.push-destination",1]',
    ])
      expect(isPhoneProof(proof)).toBe(true);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(isPhoneProof(cyclic)).toBe(true);
  });

  it("uses each grant once on this phone", () => {
    const ledger = createWatchGrantLedger();
    expect(ledger.claim(grant().grantId)).toBe(true);
    expect(ledger.claim(grant().grantId)).toBe(false);
    expect(ledger.claim("wg1_aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff")).toBe(true);
    expect(ledger.claim("p16_aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff")).toBe(false);
    expect(createWatchGrantLedger().claim(grant().grantId)).toBe(true);
  });

  it("counts a decision only with a matching committed record", () => {
    const g = grant();
    const receipt = {
      receiptId: "wr1_99999999-8888-4777-8666-555555555555",
      grantId: g.grantId,
      approvalId: g.approvalId,
      actionHash: g.actionHash,
      watchKeyId: g.watchKeyId,
      decision: "APPROVED",
      decidedAtMs: now + 1000,
      committed: true,
    };
    expect(committedWatchDecision(receipt, g, "APPROVED")).toBe(true);
    expect(committedWatchDecision(receipt, g, "REJECTED")).toBe(false);
    for (const bad of [
      { committed: false },
      { committed: "true" },
      { receiptId: "r1" },
      { receiptId: "wr1_" + "-".repeat(36) },
      { grantId: "wg1_aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff" },
      { approvalId: "p16_00000000-2222-4333-8444-555555555555" },
      { actionHash: "v1:" + "d".repeat(64) },
      { watchKeyId: "key:" + "b".repeat(32) },
      { decidedAtMs: g.expiresAtMs },
      { decidedAtMs: 0 },
      { decidedAtMs: 1.5 },
    ])
      expect(committedWatchDecision({ ...receipt, ...bad }, g, "APPROVED")).toBe(false);
    expect(committedWatchDecision({ ...receipt, phoneReceipt: true }, g, "APPROVED")).toBe(false);
    const { committed: _c, ...ack } = receipt;
    expect(committedWatchDecision(ack, g, "APPROVED")).toBe(false);
    expect(
      committedWatchDecision(
        { success: true, approvalId: g.approvalId, actionHash: g.actionHash, decision: "APPROVED" },
        g,
        "APPROVED",
      ),
    ).toBe(false);
  });
});
