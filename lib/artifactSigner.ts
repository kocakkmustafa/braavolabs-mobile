// KOD-07: the exact #638 artifact-review.v1 signing input, after the enrolled
// tenant, user, device and key prefix. Fields: origin session, run, approval
// UUID, revision UUID (actionId), actionHash, nonce, expiresAtMs, decision.
// Kept disjoint from the #213 paired review shape: a run starting with pr16_
// or pex_ and a p16_ approval are refused here, and #213 never accepts a bare UUID.
// PhoneKey.swift and ArtifactInput.java carry this exact pattern (tested).
export const artifactTail = /^"[A-Za-z0-9_:-]{1,200}","(?!pr16_|pex_)[A-Za-z0-9_:-]{1,200}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]$/;

export function artifactPrefix(tenantId: string, userId: string, deviceId: string, keyId: string) {
  return JSON.stringify(["braavo.signed-approval", 1, "ES256", tenantId, userId, deviceId, keyId]).slice(0, -1) + ",";
}

export function isArtifactInput(input: string, prefix: string) {
  return input.length <= 1152 && input.startsWith(prefix) && artifactTail.test(input.slice(prefix.length));
}
