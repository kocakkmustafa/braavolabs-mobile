import { expect, it } from "vitest";
import fixtures from "./auditReceipt.fixture.json";
import { readAuditReceipt } from "./auditReceipt";
import { vectors } from "./artifactReviewVectors";

// Independent synthetic bindings for the two #627 examples. Production
// mappings must come from a protected read, never from the receipt.
const shared = {
  actorRef: "b3ea6eb80bf0aea36aa9e2ae06a8f4c0",
  sessionRef: "7a5bb3267f5e06a7ef154c8796286b5a",
  tenantRef: "ca065a8303b4bb785b10acfb91306483",
  runRef: "a0c0ed64aa0036b8b144f834ad037be3",
  expiresAtMs: 1800000060000,
};
const approved = {
  ...shared, decision: "APPROVED",
  deviceRef: "be096b57fc631ea82118d5462f0613ea",
  phoneSessionRef: "90b58135c47649aecccf9b2ac93c8b35",
  approvalRef: "daa467994bd4c1f418327bc2a7286057",
  actionRef: "b580f56f1336dd73d61a4d83c2efeaf8",
} as const;
const rejected = {
  ...shared, decision: "REJECTED",
  deviceRef: "10681e7fb506da748e569c82292a959d",
  phoneSessionRef: "b97b211c6fadd64c066f44a1d7e191a5",
  approvalRef: "1b4fc9756fd915056f13b580fd912058",
  actionRef: "91178e7ace337a4f0770fac821d327ee",
} as const;

it.each([[fixtures.approved, approved], [fixtures.rejected, rejected]] as const)("projects only the matched outcome and time", (row, expected) => {
  expect(readAuditReceipt(row, expected)).toEqual({ decision: expected.decision, decidedAtMs: row.decidedAtMs });
  for (const field of Object.keys(row)) {
    expect(readAuditReceipt({ ...row, [field]: undefined }, expected)).toBeNull();
  }
  for (const field of Object.keys(expected).filter(key => key.endsWith("Ref"))) {
    expect(readAuditReceipt(row, { ...expected, [field]: "f".repeat(32) })).toBeNull();
  }
  expect(readAuditReceipt(row, { ...expected, expiresAtMs: row.decidedAtMs })).toBeNull();
});

it.each([null, fixtures, [], { version: 2 }, { protocol: "other" }, { extra: "private" },
  { receiptRef: "A".repeat(32) }, { receiptRef: "a".repeat(31) }, { receiptRef: "a".repeat(32) + "\n" },
  { decision: "REJECTED" }, { decidedAtMs: 1.2 }, { decidedAtMs: 0 }, { decidedAtMs: Infinity },
  { scope: { ...fixtures.approved.scope, note: "private" } },
])("rejects malformed or expanded projection %#", changes => {
  const row = changes === null || changes === fixtures || Array.isArray(changes)
    ? changes : { ...fixtures.approved, ...changes };
  expect(readAuditReceipt(row, approved)).toBeNull();
});

it("rejects a phone session that aliases the origin even with matching refs", () => {
  const phoneSessionRef = approved.sessionRef;
  expect(readAuditReceipt({ ...fixtures.approved, phoneSessionRef }, { ...approved, phoneSessionRef })).toBeNull();
});

it("takes a version 2 receipt only for the digest of words that were signed", () => {
  const { receipt } = vectors.v2, { scope, wordsDigest } = receipt;
  const expected = { actorRef: receipt.actorRef, deviceRef: receipt.deviceRef, sessionRef: receipt.sessionRef, phoneSessionRef: receipt.phoneSessionRef,
    ...scope, decision: "REJECTED", expiresAtMs: 1797590000000 } as const;
  const { wordsDigest: _, ...plain } = { ...receipt, version: 1 };
  expect(readAuditReceipt(receipt, { ...expected, wordsDigest })).toEqual({ decision: "REJECTED", decidedAtMs: receipt.decidedAtMs });
  expect(readAuditReceipt(plain, expected)).toBeTruthy();
  expect(readAuditReceipt(receipt, expected)).toBeNull();
  for (const wrong of [plain, { ...receipt, version: 1 }, { ...receipt, wordsDigest: "0".repeat(64) }, { ...plain, version: 2 }, { ...receipt, words: "x" }])
    expect(readAuditReceipt(wrong, { ...expected, wordsDigest })).toBeNull();
  expect(readAuditReceipt({ ...receipt, decision: "APPROVED" }, { ...expected, decision: "APPROVED", wordsDigest })).toBeNull();
});
