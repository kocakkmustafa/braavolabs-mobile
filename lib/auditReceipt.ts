import type { ApprovalDecision } from "./approvalDecision";

const parties = ["actorRef", "deviceRef", "sessionRef", "phoneSessionRef"] as const;
const scope = ["tenantRef", "runRef", "approvalRef", "actionRef"] as const;
const fields = ["protocol", "version", "receiptRef", "decision", "decidedAtMs", "scope", ...parties];

type BoundDecision = Record<typeof parties[number] | typeof scope[number], string> & {
  decision: ApprovalDecision;
  expiresAtMs: number;
};

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(value, key));
}

function reference(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

// #701 returns opaque, tenant-private aliases. Only the authenticated endpoint
// binds them to the requested approval. Never derive them from local IDs.
export function parseAuditReceipt(value: unknown) {
  if (!exact(value, fields) || value.protocol !== "braavo.decision-audit" || value.version !== 1 ||
      !reference(value.receiptRef) || value.phoneSessionRef === value.sessionRef ||
      (value.decision !== "APPROVED" && value.decision !== "REJECTED")) return null;
  const { decidedAtMs, scope: refs } = value;
  if (typeof decidedAtMs !== "number" || !Number.isSafeInteger(decidedAtMs) || decidedAtMs <= 0 ||
      decidedAtMs > 8_640_000_000_000_000 ||
      !exact(refs, scope)) return null;
  for (const key of parties) if (!reference(value[key])) return null;
  for (const key of scope) if (!reference(refs[key])) return null;
  return { decision: value.decision as ApprovalDecision, decidedAtMs, receiptRef: value.receiptRef,
    parties: Object.fromEntries(parties.map(k => [k, value[k]])), scope: refs };
}

// Offline comparison requires independently authenticated bindings.
export function readAuditReceipt(value: unknown, expected: BoundDecision) {
  const receipt = parseAuditReceipt(value);
  if (!receipt || receipt.decision !== expected.decision || !Number.isSafeInteger(expected.expiresAtMs) ||
      receipt.decidedAtMs >= expected.expiresAtMs ||
      parties.some(key => receipt.parties[key] !== expected[key]) ||
      scope.some(key => receipt.scope[key] !== expected[key])) return null;
  return { decision: expected.decision, decidedAtMs: receipt.decidedAtMs };
}
