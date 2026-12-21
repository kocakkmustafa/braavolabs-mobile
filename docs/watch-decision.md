# Watch decisions (MOB-12)

Status: OFF. Nothing calls this code and the Watch status plugin is disabled;
`WATCH_DECISIONS = false` marks the intent but is not itself a gate yet.

A Watch approve or reject needs its own proof. A phone review, phone signature,
pairing handle or phone receipt never travels to the Watch and never counts as a
Watch decision. Until the server pieces below exist, the Watch keeps showing
counts and the "review on your iPhone" hint only (#166, #224).

## What is in the app

- `lib/watchDecision.ts`: the exact signing input, a strict grant parser, the
  relay envelope, a phone-side once-per-grant ledger, a phone-proof detector and
  the committed-record check.
- `native/watch-status/WatchDecision.swift` (Watch target only, never the phone
  host): a Secure Enclave P-256 key that needs user presence (wrist or passcode)
  for each signature, no software fallback (nil when the enclave is missing, as
  in the simulator). The key and the used-grant set live only in memory for the
  current Watch app session, so local single use is a backstop; the server's
  single-use consume is the authority. It signs only the Watch input for its
  own ids (ASCII, byte-exact prefix), once per grant, inside a 120 second
  window. A grant is spent before signing, so a failed attempt is not retried.
- `scripts/check-watch-decision.swift`: host check of the same signer with a
  software key (single use, failed attempt spends the grant, expiry, phone
  protocol, phone artifact tail, non-ASCII variant and adjacent shapes refused,
  signature verifies). Run by hand; not wired into CI.
- The phone only checks the signature's format when relaying; it does not hold
  the Watch public key. The server verifies the signature.

## Signing input

```
["braavo.watch-decision",1,"ES256",tenantId,userId,watchDeviceId,watchKeyId,
 grantId,approvalId,actionHash,nonce,expiresAtMs,decision]
```

- `watchDeviceId` is `watch:<32 hex>`, `watchKeyId` is `wkey:<32 hex>`; the phone
  uses `phone:`/`key:`. Different protocol name and id namespaces keep the two
  signers disjoint in both directions (tested against `artifactSigner`).
- `grantId` is `wg1_<uuid>`, `approvalId` the paired `p16_<uuid>`, `actionHash`
  `v1:<64 hex>`, `nonce` 32 base64url, `expiresAtMs` at most 120 s ahead.
- Signature: raw r||s, base64url, 86 characters.

## Server contract still needed (not built)

1. Watch enrollment: a Watch key enrolled from the Watch itself, bound to the
   user, tenant and live phone pairing, with its own device and key ids,
   revocation and expiry. A phone key is never accepted as a Watch key.
2. Issuer: one live grant per approval and Watch key, short expiry, bound to the
   live user/session and the exact action hash; issuing a new grant revokes the
   old one.
3. Decide: verify the Watch signature over the exact input above, consume the
   grant once (single-use row), and commit the approval decision and a Watch
   decision record in the same transaction.
4. Receipt: `{receiptId: "wr1_<uuid>", grantId, approvalId, actionHash,
watchKeyId, decision, decidedAtMs, committed: true}` read in a fresh
   transaction. `committedWatchDecision` accepts only that exact record.

When the Watch UI is wired, call `sign` off the main thread with an
`LAContext`, as `PhoneKey.swift` does: a passcode prompt must not block the UI,
and a failed prompt spends that grant.

The tables for 1–4 are shared schema; the request is filed with coordination
(MOB-12 schema request). No route, flag or UI is wired until it is merged.
