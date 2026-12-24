# Android destination proof: release-process checklist (MOB-15)

Code boundary (build setting OFF): `lib/androidPairing.ts` receives the
`pairing-challenge` data message (foreground, remote push only); notification
routing (`resolveNotificationRoute`, tap handling) ignores that kind and the
foreground handler shows nothing for it. The build setting
`EXPO_PUBLIC_DESTINATION_PROOF` (`destinationProofEnabled` in
`lib/pushChallenge.ts`) stays unset until the steps below are done. The joined
path with the setting on is tested in `lib/destinationProof.test.ts`.

Belongs to the release process, not to code sessions:
1. New Play package/build with the Firebase `google-services.json` bound
   through `GOOGLE_SERVICES_JSON` (package `com.braavolabs.mobile`).
2. Real Android device: install that build, grant notification permission,
   confirm the data message arrives in the foreground with the screen on and
   is neither shown nor routed; confirm Doze/background behaviour separately.
3. Protected single-registration sender (`PAIRED_PRIVATE_PUSH`) enabled on the
   platform, then build with `EXPO_PUBLIC_DESTINATION_PROOF=1`. No code change;
   any other value is off. The enrollment screens themselves are still behind
   their own build switches, `EXPO_PUBLIC_` and the name (`PHONE_APPROVAL_SESSIONS`, `PAIRING_INTAKE`,
   `APPROVAL_PUSH_DETAIL`).
Founder gates: entering push credentials. The public 2.0 store release is the founder's; a proof build is not.
