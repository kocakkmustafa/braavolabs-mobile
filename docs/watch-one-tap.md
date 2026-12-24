# One-tap Watch decision (EK4-05)

Status: OFF. The build switch `EXPO_PUBLIC_WATCH_DECISIONS=1` opens all three constants and the native target. `WATCH_ONE_TAP = false` (`lib/watchOneTapFlag.ts`) and MOB-12's
`WATCH_DECISIONS = false`; every tap reads both and is refused unless both are
on. There is no parameter that overrides them. `lib/watchLink.ts` is its one caller.

Built on MOB-12 (`lib/watchDecision.ts`, `docs/watch-decision.md`).

## One tap

`lib/watchOneTap.ts` runs one tap on the phone, between the Watch and the
server:

1. Check the decision (`APPROVED` or `REJECTED`), parse the server grant
   strictly on a plain-data copy (120 s window; a grant carrying phone proof is
   refused) and build the exact Watch signing input.
2. Spend the grant in the once-per-grant ledger **before** the Watch is asked.
   A second tap with the same grant is refused; a second tap while one is in
   flight is refused without spending its grant. An approval stays locked while
   a server request for it is still running, also after that tap timed out, so
   a fresh grant cannot race an earlier decision from this phone. The lock ends
   when the request settles, or at the latest 60 s after the grant expired, so
   a hung request cannot block the approval for good. A late Watch signature
   is never relayed, so it holds no lock.
3. Ask the Watch to sign that one input, bounded by the grant expiry. A missing
   or malformed signature, or one that arrives after expiry, is not relayed.
4. Relay the MOB-12 envelope to the server, bounded by 10 s (not by the grant
   window: the receipt's decision time is checked against the window).
5. Count the decision only if the answer (as a plain-data copy) is the
   committed Watch record for the same grant, approval, action, Watch key and
   decision, decided inside the window (`committedWatchDecision`).

## Results

- `refused`: nothing was spent and nothing was sent (off, busy, bad decision,
  bad grant, phone proof, grant already used, or an internal error before the
  grant was spent).
- `unknown`: the grant is spent and the decision may or may not be recorded
  (no signature, expired, server error, timeout, record does not match, or an
  internal error after the grant was spent). It names the grant and approval.
  Never shown as approved or rejected and never retried with the same grant:
  the user checks on the iPhone.
- `committed`: the server's committed record matches this tap exactly.

## Around it

- Enrolment, messages, screens and routes: `docs/watch-decision.md`.
- The server enforces single use per grant and at most one committed decision per
  approval: the phone ledger and lock live in memory (one instance in
  `lib/watchLink.ts`) and do not survive an app restart.
- `unknown` after the envelope left the phone is shown as "not known" and can be
  looked up; before that point nothing was sent and the review opens again.
- Whole path with the switches on: `lib/watchReview.test.ts`.
- Real Watch checks are open (Secure Enclave is not available in the Watch simulator).
