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

Open advisories (BRA-553, `pnpm audit` on 2026-12-12: 23 records, 22 high or moderate tar and 1 moderate glob).
All are in build/dev tooling that is not part of the app bundle (no dependency path from the
app's own code). They are silenced only by the time-limited, id-by-id `pnpm.auditConfig.ignoreGhsas`
list in `package.json` (section below), guarded by `lib/auditFloors.test.ts`.

| Advisories                                             | Package    | Why they are still open                                                                                                                                                                                                                                                                                                                                         | Remove when                                                               |
| ------------------------------------------------------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 22 (the fixes are in tar 8.0.0 / 8.0.2)                | tar@7.5.24 | Only `@expo/cli` uses it (`expo > @expo/cli > tar`, template/tarball extraction in `utils/npm.js` and `utils/tar.js`). tar 8 changes `extract()` to return a Promise instead of a stream, which `@expo/cli` 54 pipes into (`npm.js:187`); its newest SDK-54 release (54.0.28) still asks for `^7.5.2`. tar 7.5.24 (already applied) closes GHSA-ph3c-p786-j4rp. | The Expo SDK upgrade (BRA-103) brings an `@expo/cli` that supports tar 8. |
| 1 moderate (GHSA-c6wh-w8c3-cv3g; fixed in glob 14.0.6) | glob@7.2.3 | `chromium-edge-launcher` calls `rimraf` as a callback function (`dist/edge-launcher.js:301`, needs rimraf 3 which uses glob 7), `test-exclude@6` calls `promisify(require("glob"))` (`index.js:5`), and React Native / codegen call the glob 7 function API; glob 14 removed it.                                                                                | React Native and Expo tooling move off glob 7 (BRA-103).                  |

Closed in BRA-295 with `pnpm.overrides` (same major line, no API change):
`ws` 6.2.7 / 7.5.14 / 8.23.1, `cross-spawn` 7.1.2, `node-forge` 1.4.4, `terser`
5.51.4, `minimatch` 11.0.10, `tar` 7.5.24. BRA-553 also closed `css-what` 6.2.2 (override to 8.1.0; `css-select` 5.2.2 still selects with it, `expo export` for android and ios still bundles). `glob` 7.2.3 could not be forced to 14 (see the table). `lib/auditFloors.test.ts` pins the floors.

`terser` (5.46.2 → 5.51.4, via `metro-minify-terser`): closed, but it is the one bump
with an effect on the shipped app. The minifier upgrade changes the bytes of the
shipped JS bundle. After the next real build, run the H1 launch smoke test (cold
start, sign in, browse the tabs, Settings → Plan, relaunch keeps the session).

**Accepted CI state until BRA-103 (Braavolabs Yönetim kararı, 2026-12-12; supersedes the 2026-12-05 "no ignore list" decision):**
the 23 known open records (22 tar, 1 glob) are listed one by one in `osv-scanner.toml`
(`[[IgnoredVulns]]`, no wildcards, `ignoreUntil = 2027-03-12`, each with a BRA-103 reason). The OSV
job (`security.yml`) is green on the clean tree and fails on any record beyond them. `pnpm audit`
uses the same 23 ids through `pnpm.auditConfig.ignoreGhsas`. Re-triage at the deadline.

GHSA-g3hv-75wg-m249 (minimatch, glob-pattern
DoS; affects minimatch >=7.0.0 <11.0.1) was listed here before. It needs no
exception: the lockfile resolves minimatch 3.1.5 (outside the affected range) and
11.x (patched), and the `minimatch@>=9.0.0 <11.0.1` override keeps the 9/10-range
requests on 11.x. `lib/auditExceptions.test.ts` pins this.

## BRA-553: time-limited `pnpm audit` exception (until 2027-03-12)

`pnpm.auditConfig.ignoreGhsas` in `package.json` lists 23 advisories, one by one: 22 for tar
and GHSA-c6wh-w8c3-cv3g for glob 7.2.3. Reasons: see the table above (tar only reaches the build via
`expo > @expo/cli > tar@7.5.24`; glob 7 is called through its function API by build tooling).
Deadline: 2027-03-12 (same date as `osv-scanner.toml`). Closed by: the Expo SDK 58 upgrade
(BRA-103). `lib/auditFloors.test.ts` fails if the list holds an id outside this section or if today is
after 2027-03-12. Adding an id there is a human review gate.

- GHSA-c6wh-w8c3-cv3g (glob)
- GHSA-25mm-r35j-6hgm (tar)
- GHSA-343g-5v7x-x325 (tar)
- GHSA-3wwj-8j6r-q339 (tar)
- GHSA-4pf9-5fpx-xmr6 (tar)
- GHSA-5qxq-cgm8-6j7r (tar)
- GHSA-6wwr-g865-f46r (tar)
- GHSA-72fp-85cc-g945 (tar)
- GHSA-7c32-79xj-j3jp (tar)
- GHSA-9239-v992-p74f (tar)
- GHSA-98v3-7xjr-fg83 (tar)
- GHSA-9hmx-4f52-v64x (tar)
- GHSA-ffhw-4r4q-5cwv (tar)
- GHSA-gvrf-jx37-rjv5 (tar)
- GHSA-hqgx-p3r3-2cfg (tar)
- GHSA-jmj2-9c5q-vw73 (tar)
- GHSA-mhqm-9wj8-w7r4 (tar)
- GHSA-mpg7-vg3p-wc3m (tar)
- GHSA-p96f-8xj2-g85p (tar)
- GHSA-qv2w-fc3h-pm27 (tar)
- GHSA-rgjp-p5j7-w36x (tar)
- GHSA-wpwg-r92p-fjjh (tar)
- GHSA-xm6h-2993-3ch9 (tar)
