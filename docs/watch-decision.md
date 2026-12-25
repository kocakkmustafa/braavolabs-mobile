# Watch decisions (MOB-12)

Status: OFF. `WATCH_DECISIONS` and `WATCH_ONE_TAP` are false and the Watch plugin is
disabled in `app.json`. All three open with `EXPO_PUBLIC_WATCH_DECISIONS=1`; the server has its own
switch (`WATCH_DECISIONS`, and `WATCH_APPROVALS` before a Watch may approve).

A Watch approve or reject needs its own proof. A phone review, phone signature,
pairing handle or phone receipt never travels to the Watch and never counts as a
Watch decision.

The Watch holds two things and nothing else: this approval, with approve and reject, and the
spoken reply on the notification of a question (`docs/session-reply.md`). Without an open
approval the Watch app says where one comes from, or that the iPhone is not in reach. A tap
that the iPhone does not take now is never sent later.

## What is in the app

- `lib/watchDecision.ts`: the exact signing input, a strict grant parser, the
  relay envelope, a phone-side once-per-grant ledger, a phone-proof detector and
  the committed-record check.
- `native/watch-status/WatchDecision.swift` (Watch target only, never the phone
  host): a Secure Enclave P-256 key that needs user presence (wrist or passcode)
  for each signature, no software fallback (nil when the enclave is missing, as
  in the simulator). The key and the used-grant set live only in memory for the
  current Watch app session, so local single use is a backstop; the server's
  single-use consume is the authority. It signs only for the approval and the
  choice that were just tapped, and only the Watch input for its
  own ids (ASCII, byte-exact prefix), once per grant, inside a 120 second
  window. A grant is spent before signing, so a failed attempt is not retried.
- `scripts/check-watch-decision.swift`: host check of the same signer with a
  software key (single use, failed attempt spends the grant, expiry, phone
  protocol, phone artifact tail, non-ASCII variant and adjacent shapes refused,
  signature verifies). `lib/swiftHost.test.ts` runs it on a Mac with Xcode; GitHub runs Linux and skips it.
- `lib/watchEnrollment.ts`: the two enrolment texts (below). `PhoneKey.swift`
  `signWatch` signs the first one only, with Face ID or Touch ID.
- `lib/watchLink.ts`: connects the Watch once per phone session, offers the
  review that is open in front, takes one tap and runs `docs/watch-one-tap.md`.
  `app/approval/[id].tsx` is its only caller; the outcome is kept and looked up
  by `lib/approvalDecisionFlow.ts`, as for a decision on the phone.
- `native/watch-status/WatchLink.swift` (Watch only) holds the Watch side's
  states; `WatchBridge.swift` (phone host) only carries messages.
  `scripts/check-watch-link.swift` runs the Watch side on a Mac, from the same test.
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

## Enrolment

Both texts end at most 120 s ahead (the app asks for 90 s). The server checks both.

```
phone key: ["braavo.watch-enrollment",1,"ES256",tenantId,userId,phoneDeviceId,phoneKeyId,
            watchDeviceId,watchKeyId,watchPublicKey,validForSec,expiresAtMs]
Watch key: ["braavo.watch-possession",1,"ES256",tenantId,userId,phoneDeviceId,phoneKeyId,
            watchDeviceId,watchKeyId,watchPublicKey,expiresAtMs]
```

The Watch builds its text itself. Tenant and user ids never start with a device
namespace (`phone:`, `key:`, `watch:`, `wkey:`), in any letter case, on the phone, the
Watch and the server.

## Messages between iPhone and Watch

JSON after the head `decide-v1:`, live messages only (both apps in front), never queued.

| Message | From | Content | Answer |
| --- | --- | --- | --- |
| `enroll` | iPhone | tenant, user, phoneDevice, phoneKey, expiresAtMs | device, key, publicKey, signature |
| `offer` | iPhone | round, approvalId, text, whole, canApprove; repeated every 8 s | ok |
| `clear` | iPhone | round | ok |
| `tap` | Watch | round, approvalId, decision | `ok` or `no` |
| `sign` | iPhone | round, input | signature |
| `result` | iPhone | round, approvalId, status `APPROVED`, `REJECTED`, `ALREADY` (decided elsewhere before), `UNKNOWN` or `NOT_SENT` | ok |

- `round` names one showing of a review on the iPhone. A tap, a grant to sign or a
  result of an older showing counts nowhere, and a new showing replaces a tap whose
  result was lost.
- Leaving the review while the Watch is asked sends nothing: the review opens again.
- A refused Face ID at the enrolment ends the phone session, as at every other prompt
  of that key.
- The offer goes away on the Watch 25 s after the last repeat, and at once when the
  review leaves the iPhone screen or is decided there.
- A Watch can approve only when the server says so at the enrolment, the whole text
  fits (2,000 characters) and the review needs no picture or typed text to be read.
  Otherwise "approve" is not there, the Watch says to approve on the iPhone, and only "reject" stays. A site permission and a pause or resume of an outside automation are not offered to the Watch.
- The pairing handle, the phone key and the phone's signatures are in no message.

## Server routes

`POST /watch-decisions/v1/{keys,grants,decisions,receipt}` with the account's token
and the phone's pairing handle. A grant is refused by the phone unless it names the
approval and the action hash of the review on its screen. The receipt is
`{receiptId: "wr1_<uuid>", grantId, approvalId, actionHash, watchKeyId, decision,
decidedAtMs, committed: true}`; `committedWatchDecision` accepts only that exact record.
`grants` and `decisions` answer 409 when the request of this phone was already decided; every other refusal is one 404.

## Not checked yet

The Secure Enclave, the passcode prompt and live messages need a real Watch and iPhone.
