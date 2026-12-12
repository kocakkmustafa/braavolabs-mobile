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

Open advisories (BRA-295, `pnpm audit` on 2026-12-05: 31 before, 21 now: 19 high,
2 moderate). All are in build/dev tooling that is not part of the app bundle (no
dependency path from the app's own code). They are not silenced in CI config; they
stay visible in `pnpm audit` until the upgrade below.

| Advisories | Package | Why they are still open | Remove when |
|---|---|---|---|
| 20 (19 high, 1 moderate; the fixes are in tar 8.0.0 / 8.0.2) | tar@7.5.24 | Only `@expo/cli` uses it (template/tarball extraction in `utils/npm.js` and `utils/tar.js`). tar 8 changes `extract()` to return a Promise instead of a stream, which `@expo/cli` 54 pipes into; its newest SDK-54 release (54.0.28) still asks for `^7.5.2`. tar 7.5.24 (already applied) closes GHSA-ph3c-p786-j4rp. | The Expo SDK upgrade (BRA-103) brings an `@expo/cli` that supports tar 8. |
| 1 moderate (fixed in glob 14.0.6) | glob@7.2.3 | Reached via `rimraf@3` (`chromium-edge-launcher`, dev middleware), React Native codegen and `test-exclude@6`. They call the glob 7 function API, which glob 14 removed; forcing 14 would break native codegen. | React Native and Expo tooling move off glob 7 (BRA-103). |

Closed in BRA-295 with `pnpm.overrides` (same major line, no API change):
`ws` 6.2.7 / 7.5.14 / 8.23.1, `cross-spawn` 7.1.2, `node-forge` 1.4.4, `terser`
5.51.4, `minimatch` 11.0.10, `tar` 7.5.24. `lib/auditFloors.test.ts` pins the floors.

`terser` (5.46.2 → 5.51.4, via `metro-minify-terser`): closed, but it is the one bump
with an effect on the shipped app. The minifier upgrade changes the bytes of the
shipped JS bundle. After the next real build, run the H1 launch smoke test (cold
start, sign in, browse the tabs, Settings → Plan, relaunch keeps the session).

**Accepted CI state until BRA-103 (Braavolabs Yönetim kararı, 2026-12-12; supersedes the 2026-12-05 "no ignore list" decision):**
the 26 known open records (22 tar, 1 glob, 3 css-what) are listed one by one
in `osv-scanner.toml` (`[[IgnoredVulns]]`, no wildcards, `ignoreUntil = 2027-03-12`, each with a
BRA-103 reason). The OSV job (`security.yml`) is green on the clean tree and fails on any record
beyond them. `pnpm audit --audit-level=moderate` in `ci.yml` still reports the same records until
the Expo SDK upgrade (BRA-103) removes them. Re-triage at the `ignoreUntil` date.

GHSA-g3hv-75wg-m249 (minimatch, glob-pattern
DoS; affects minimatch >=7.0.0 <11.0.1) was listed here before. It needs no
exception: the lockfile resolves minimatch 3.1.5 (outside the affected range) and
11.x (patched), and the `minimatch@>=9.0.0 <11.0.1` override keeps the 9/10-range
requests on 11.x. `lib/auditExceptions.test.ts` pins this.
