// EKP-08: the signing input of one ordered review (platform docs/ordered-review.md), after the
// enrolled tenant, user, device and key prefix. Fields: key session, run, "ordered-review:<challenge>",
// "step:<index>:<position>", action hash, challenge without dashes, deadline, decision.
// The approval field keeps it apart from every other signed approval, in both directions.
// PhoneKey.swift and OrderedInput.java carry this exact pattern (tested).
export const orderedTail = /^"[A-Za-z0-9_:-]{1,200}","[A-Za-z0-9_:-]{1,200}","ordered-review:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","step:(?:0|[1-9][0-9]{0,3}):(?:0|[1-9][0-9]{0,3})","v1:[a-f0-9]{64}","[a-f0-9]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]$/;

export function orderedPrefix(tenantId: string, userId: string, deviceId: string, keyId: string) {
  return JSON.stringify(["braavo.signed-approval", 1, "ES256", tenantId, userId, deviceId, keyId]).slice(0, -1) + ",";
}

export function isOrderedInput(input: string, prefix: string) {
  return input.length <= 1152 && input.startsWith(prefix) && orderedTail.test(input.slice(prefix.length));
}
