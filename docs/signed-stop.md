# Signed Stop record (AJS-08 b, phone)

Phone side of the platform contract in `packages/api/src/modules/approval/paired-audit.md` ("Stop authority").
Build flag `EXPO_PUBLIC_SIGNED_STOP=1`, **OFF** by default. It also needs phone approval sessions, the phone key
plugin and the paired approval screen, all of which are OFF. With the flag off no request is made, and the Stop
button, dialog and requests are exactly as before.

- **Hold.** When the approval screen has opened and verified a paired delivery, the phone calls
  `POST /paired-stops/v1/review` once and compares tenant, user, device, key, origin session, run and relay session
  with that delivery. Any difference or extra key means nothing is held. The paired review names the relay session only
  while the server switch `PAIRED_PHONE_STOP` is on; without it nothing is asked or held. For an execution grant the
  server may name either the grant's approval run or the executing run that the signed bytes name; the Stop is held for
  the run it names. It is asked then, not at Stop, because an observed
  host end revokes the delivery. The hold lives in memory and ends with the phone session (at most five minutes, earlier
  when the access token is renewed). Turning the server switch on or off while an approval is open closes that approval
  screen once, because the reviewed bytes changed; it opens again only from
  a new notification tap.
- **Stop.** The ordinary `POST /runs/:id/stop` is sent first and never waits. Only when the phone holds a delivery
  for that run does the dialog announce the extra signature, and the enrolled key then signs
  `["braavo.signed-stop",1,"ES256",tenantId,userId,deviceId,keyId,sessionId,runId,relaySessionId,nonce,expiresAtMs]`.
  Fresh nonce per attempt, 60 s window (the contract allows 120 s on the server clock; the rest is room for clock
  difference), one prompt per run and phone session, no automatic retry.
- **Wording.** "Saved" appears only with a valid `braavo.stop-audit` receipt from inside this attempt's window. A
  refusal before the claim (400, 401, 403, 429) or an unsigned attempt says this attempt saved no record; a 404
  (which also answers a replay), 503, timeout or lost reply says it is not known. None of the lines
  says anything about the run; the run status comes only from the ordinary Stop and the run read.
- **Lost answer.** The answer names the attempt (`{runId, nonce}`), and only an answer for this run and nonce counts.
  After an unknown outcome the phone reads `POST /paired-stops/v1/receipt` with `{approvalId, nonce}`: at once, after
  3 s and 10 s, and whenever the run is opened, focused or the app comes to the front, one read at a time (a read due
  while another hangs follows it) and only while the same phone session lives. A 404 there leaves the outcome unknown, never "failed". The record is never sent twice.
- **Leaving the screen.** The outcome is kept per run in `lib/stopOutcome.ts`, in memory, for the sign-in that made it.
  The run screen only reads it, so the line is still there when the person comes back.
- **Signers are disjoint.** `signStop` accepts only this input, and the `signed-approval` operations refuse it
  (`lib/stopSigner.ts`, `PhoneKey.swift`, `StopInput.java`, same pattern and 120 s bound, tested).
- **Focus.** If the app is not in front, or on Android another window (for example the error alert of a failed Stop)
  keeps focus for 2 s, no prompt appears. The native side then answers `false`, not a denial: this Stop saves no
  record, but the phone key, the session and the hold stay, and the next confirmed Stop may sign.
- Cancelling the biometric prompt, or leaving the app while it is shown, retires the phone key and session, as for
  every other phone signature.

Known gaps: the server accepts a Stop only for the approval run of a delivery (`pr16_` and execution anchors) until
the database function takes the executing run of an execution grant too; the phone is ready for both. The outcome does
not survive closing the app, and the receipt cannot be read once the phone session has ended (five
minutes, or a renewed access token). A real
Secure Enclave or Android Keystore signature is not verified (needs a phone).
