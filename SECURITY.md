# Security Policy — Braavolabs Mobile

## Reporting a vulnerability

Don't open a public issue for security findings. Email
**security@braavolabs.com** with a summary, reproduction steps, and
your assessment of impact. We acknowledge within 48 hours.

## Mobile-specific scope

In scope:

- Bypass of the App Store / Play Billing flow that grants Braavolabs
  entitlement without a verified receipt
- Local secure-store leakage (Keychain / EncryptedSharedPreferences)
  of refresh tokens, push tokens, or LLM credentials
- Push-notification handling that could leak data across users
- Deep-link routing that could trick the app into authenticated
  actions outside the user's intent
- Privacy manifest / data-collection mismatches with App Store / Play
  Store declarations

Out of scope:

- The web side — report those at the web repo's `SECURITY.md`
- Issues in upstream stores (Apple StoreKit / Google Play Billing
  bugs — please report those to Apple/Google directly)
- Theoretical issues without a reproducible exploit path on a
  current EAS preview / production build

## App Store / Play Store coordination

When a vulnerability requires a binary patch (not just an OTA update),
we coordinate with the reporter on the disclosure timeline so an EAS
build can complete review before the advisory goes public.
