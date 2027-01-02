// KOD-07: the exact #638 artifact-review.v1 signing input, after the enrolled
// tenant, user, device and key prefix. Fields: origin session, run, approval
// UUID, revision UUID (actionId), actionHash, nonce, expiresAtMs, decision.
// Kept disjoint from the #213 paired review shape: a run starting with pr16_
// or pex_ and a p16_ approval are refused here, and #213 never accepts a bare UUID.
// PhoneKey.swift and ArtifactInput.java carry this exact pattern (tested).
export const artifactTail = /^"[A-Za-z0-9_:-]{1,200}","(?!pr16_|pex_)[A-Za-z0-9_:-]{1,200}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"(APPROVED|REJECTED)"\]$/;

// Version 2 is a rejection with words and nothing else: the same fields and the SHA-256 of the words.
// An operation of its own signs it; neither version is accepted as the other.
export const artifactWordsTail = /^"[A-Za-z0-9_:-]{1,200}","(?!pr16_|pex_)[A-Za-z0-9_:-]{1,200}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}","v1:[a-f0-9]{64}","[A-Za-z0-9_-]{32}",[1-9][0-9]{12},"REJECTED","[a-f0-9]{64}"\]$/;

export function artifactPrefix(tenantId: string, userId: string, deviceId: string, keyId: string, version: 1 | 2 = 1) {
  return JSON.stringify(["braavo.signed-approval", version, "ES256", tenantId, userId, deviceId, keyId]).slice(0, -1) + ",";
}

export function isArtifactInput(input: string, prefix: string) {
  return input.length <= 1152 && input.startsWith(prefix) && artifactTail.test(input.slice(prefix.length));
}

/** 67 more than version 1: the digest with its quotes and comma. `prefix` is the one of version 2. */
export function isArtifactWordsInput(input: string, prefix: string) {
  return input.length <= 1219 && input.startsWith(prefix) && artifactWordsTail.test(input.slice(prefix.length));
}
