# Signed Stop record (AJS-08 b, phone)

Phone side of the platform contract in `packages/api/src/modules/approval/paired-audit.md` ("Stop authority").
Build flag `EXPO_PUBLIC_SIGNED_STOP=1`, **OFF** by default. It also needs phone approval sessions, the phone key
plugin and the paired approval screen, all of which are OFF. With the flag off no request is made, and the Stop
button, dialog and requests are exactly as before.

- **Hold.** When the approval screen has opened and verified a paired delivery, the phone calls
  `POST /paired-stops/v1/review` once and compares tenant, user, device, key, origin session and run with that
  delivery. Any difference or extra key means nothing is held. It is asked then, not at Stop, because an observed
  host end revokes the delivery. The hold lives in memory and ends with the phone session (at most five minutes).
- **Stop.** The ordinary `POST /runs/:id/stop` is sent first and never waits. Only when the phone holds a delivery
  for that run does the dialog announce the extra signature, and the enrolled key then signs
  `["braavo.signed-stop",1,"ES256",tenantId,userId,deviceId,keyId,sessionId,runId,relaySessionId,nonce,expiresAtMs]`.
  Fresh nonce per attempt, 60 s window (the contract allows 120 s on the server clock; the rest is room for clock
  difference), one attempt per run and phone session, no automatic retry.
- **Wording.** "Saved" appears only with a valid `braavo.stop-audit` receipt from inside this attempt's window. A
  refusal says this attempt saved no record; a 503, timeout or lost reply says it is not known. None of the lines
  says anything about the run; the run status comes only from the ordinary Stop and the run read.
- **Signers are disjoint.** `signStop` accepts only this input, and the `signed-approval` operations refuse it
  (`lib/stopSigner.ts`, `PhoneKey.swift`, `StopInput.java`, same pattern, tested).
- Cancelling the biometric prompt retires the phone key and session, as for every other phone signature.

Known gaps: the paired review does not carry the relay session, so the phone checks only its form; the receipt uses
opaque references, so the phone cannot tie it to the run id itself; a lost 200 cannot be read back. A real Secure
Enclave or Android Keystore signature is not verified (needs a phone).
