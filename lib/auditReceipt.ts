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

function reference(value: unknown) {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

/**
 * #627 read-only projection. Requires independently authenticated bindings.
 * Neither a signature check nor a substitute for a server commit or claim.
 * No endpoint or decision handler consumes this proposed format.
 */
export function readAuditReceipt(value: unknown, expected: BoundDecision) {
  if (!exact(value, fields) || value.protocol !== "braavo.decision-audit" || value.version !== 1 ||
      !reference(value.receiptRef) || value.phoneSessionRef === value.sessionRef ||
      (value.decision !== "APPROVED" && value.decision !== "REJECTED") ||
      value.decision !== expected.decision) return null;
  const { decidedAtMs, scope: refs } = value;
  if (typeof decidedAtMs !== "number" || !Number.isSafeInteger(decidedAtMs) || decidedAtMs <= 0 ||
      !Number.isSafeInteger(expected.expiresAtMs) || decidedAtMs >= expected.expiresAtMs ||
      !exact(refs, scope)) return null;
  for (const key of parties) if (!reference(value[key]) || value[key] !== expected[key]) return null;
  for (const key of scope) if (!reference(refs[key]) || refs[key] !== expected[key]) return null;
  return { decision: expected.decision, decidedAtMs };
}
