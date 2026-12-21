# One-tap Watch decision (EK4-05)

Status: OFF. `WATCH_ONE_TAP = false` (and MOB-12's `WATCH_DECISIONS = false`);
`createWatchOneTap` refuses every tap unless both are on. Nothing calls it yet,
and the Watch keeps showing counts and the "review on your iPhone" hint
(#166, #224).

Built on MOB-12 (`lib/watchDecision.ts`, `docs/watch-decision.md`).

## One tap

`lib/watchOneTap.ts` runs one tap on the phone, between the Watch and the
server:

1. Check the decision (`APPROVED` or `REJECTED`), refuse anything that looks
   like phone proof, parse the server grant strictly (120 s window) and build
   the exact Watch signing input.
2. Spend the grant in the once-per-grant ledger **before** the Watch is asked.
   A second tap with the same grant is refused; a second tap while one is in
   flight is refused without spending its grant.
3. Ask the Watch to sign that one input, bounded by the grant expiry. A missing,
   malformed or phone-like signature, or one that arrives after expiry, is not
   relayed.
4. Relay the MOB-12 envelope to the server, bounded by 10 s.
5. Count the decision only if the answer is the committed Watch record for the
   same grant, approval, action, Watch key and decision, decided inside the
   window (`committedWatchDecision`).

## Results

- `refused`: nothing was spent and nothing was sent (off, busy, bad decision,
  bad grant, phone proof, grant already used).
- `unknown`: the grant is spent and the decision may or may not be recorded
  (no signature, expired, server error, timeout, record does not match). Never
  shown as approved or rejected and never retried with the same grant: the user
  checks on the iPhone.
- `committed`: the server's committed record matches this tap exactly.

## Still needed before it can be switched on

- Server: Watch enrollment, grant issuer, signature verify with single-use
  consume and the committed decision record (shared schema, MOB-12 request).
- Transport: `askWatch` over WatchConnectivity to `WatchDecisionKey.sign` (off
  the main thread with an `LAContext`), and `submit` to the server route.
- Watch UI: approve/reject buttons in `native/watch-status` showing the three
  results, replacing the phone-only hint only when the flag is on.
- Real Watch checks (Secure Enclave is not available in the Watch simulator).
