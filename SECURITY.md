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

## Dependency audit exceptions

CI runs `pnpm audit --audit-level=moderate`. Fixable advisories are closed with
`pnpm.overrides` in `package.json`; an advisory is ignored only when no fixed
version is usable, one by one, with the reason here. Each entry is removed as
soon as a fixed version can be used.

No advisory is open or ignored as of the Expo SDK 58 upgrade (BRA-103): the lockfile no longer contains `tar` or `glob` 7, and `zod` is overridden to 4.6.6 (GHSA-mrhx-c7xc-m3w5). Neither `pnpm.auditConfig` nor `osv-scanner.toml` carries an exception; `lib/auditFloors.test.ts` enforces this.

Closed in BRA-295 with `pnpm.overrides` (same major line, no API change):
`ws` 6.2.7 / 7.5.16 / 8.23.4, `cross-spawn` 7.1.2, `node-forge` 1.7.0, `terser`
5.51.4, `minimatch` 11.0.31 (`tar` and `glob` 7 left the tree with SDK 58). BRA-553 also closed `css-what` 6.2.2 (override to 8.1.0; `css-select` 5.2.2 still selects with it, `expo export` for android and ios still bundles). Later raised the same way: `ua-parser-js` 0.7.42 / 1.0.42, `js-yaml` 4.3.3, `glob` 15.0.20. `lib/auditFloors.test.ts` pins the floors.

`terser` (5.46.2 → 5.51.4, via `metro-minify-terser`): closed, but it is the one bump
with an effect on the shipped app. The minifier upgrade changes the bytes of the
shipped JS bundle. After the next real build, run the H1 launch smoke test (cold
start, sign in, browse the tabs, Settings → Plan, relaunch keeps the session).

GHSA-g3hv-75wg-m249 (minimatch, glob-pattern
DoS; affects minimatch >=7.0.0 <11.0.1) was listed here before. It needs no
exception: the lockfile resolves minimatch 3.1.5 (outside the affected range) and
11.x (patched), and the `minimatch@>=9.0.0 <11.0.1` override keeps the 9/10-range
requests on 11.x. `lib/auditExceptions.test.ts` pins this.
