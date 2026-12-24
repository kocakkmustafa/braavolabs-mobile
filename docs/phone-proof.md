# Phone proof and "Models per app" (EK1-06, phone)

Phone side of the platform contract in `packages/api/src/modules/media/caller-identity.md`.
Build flag `EXPO_PUBLIC_PHONE_PROOF=1`, **OFF** by default. With the flag off no request
carries a proof. Sealed sessions (`EXPO_PUBLIC_SEALED_RELAY`, `docs/sealed-companion.md`) use the same key and the same
step, so with that flag alone the step is shown too; with both off no native call is made and every request is exactly
as before. The step also needs a live pairing: phone approval sessions, trusted devices and the phone key
plugin, all of which are OFF.

- **Key.** One lasting P-256 key per API address, workspace and account (`native/phone-key/InstallationKey`): Secure
  Enclave on iPhone, Android Keystore (StrongBox first, then the ordinary store) on Android. It asks for no
  fingerprint, works only while the phone is unlocked and never leaves the phone. It signs only the two texts in
  `lib/callerStatement.ts` and the sealed-session binding in `lib/relaySigner.ts`; the natives check them with the same patterns (tested).
- **Step.** "Let this phone prove itself for messages and runs" makes the key, and the paired key approves it with one
  fingerprint (`confirmInstallation`; no other operation accepts that text). The phone counts as connected only after
  the server's 201. A failure or a lost answer removes the key here and on the server; the person starts again.
- **Requests.** `lib/api.ts` signs each POST, PUT, PATCH and DELETE when it is sent, so a retry
  gets its own id and time. Not signed: `/auth/`, `/device-pairing/`, `/executor/v1/`. Without a
  signature within 3 s the request goes without the header and the server decides.
- **End.** Sign-out, another account or another login removes the key from the phone; sign-out also tells the server,
  best effort. A key that could not be removed is tried again at the next start.
- **403 `CALLER_IDENTITY_REQUIRED`.** The person reads how to connect this phone. It is never retried. If the request
  carried a proof, the phone stops saying that it is connected and offers the step again. It goes on signing, because
  the cause may be a wrong clock or a short fault; the next list that names the phone, or a new step, clears it.
- **Screen.** Settings, "Models per app": the connected apps, their permissions, a new permission, and removal after a
  question. A 404 from the server reads as "not available on this server".

Known gaps: the server routes for this key wait for their table (the permissions are there), so the phone is tested
against the contract with fakes. The removal on the server at sign-out is sent once with the token at hand; if that has
run out, the dead entry stays in the list, signs nothing, and the person can remove it. The model catalog names only picture models, so an ElevenLabs model and the voices are typed.
A phone whose clock is wrong sends a proof that the server refuses. Paths with characters outside the pattern go
without a proof. A real Secure Enclave or Android Keystore signature is not verified (needs a phone).
