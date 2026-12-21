# Android destination proof: release-process checklist (MOB-15)

Code boundary (flag OFF): `lib/androidPairing.ts` receives the
`pairing-challenge` data message (foreground, remote push only); notification
routing (`resolveNotificationRoute`, tap handling) ignores that kind and the
foreground handler shows nothing for it. `DESTINATION_PROOF` in
`components/ApprovalPhone.ts` stays `false` until the steps below are done.

Belongs to the Claude release process, not to code sessions:
1. New Play package/build with the Firebase `google-services.json` bound
   through `GOOGLE_SERVICES_JSON` (package `com.braavolabs.mobile`).
2. Real Android device: install that build, grant notification permission,
   confirm the data message arrives in the foreground with the screen on and
   is neither shown nor routed; confirm Doze/background behaviour separately.
3. Protected single-registration sender enabled on the platform, then flip
   `DESTINATION_PROOF` in a reviewed PR.
Founder gates: entering push credentials. The public 2.0 store release is the founder's; a proof build is not.
