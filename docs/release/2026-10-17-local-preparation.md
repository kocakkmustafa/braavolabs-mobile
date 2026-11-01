# Local mobile release preparation — 2026-10-17

The app remains on a release HOLD. The native projects generated in the canonical
checkout are preparation inputs, not signed release packages. No cloud build,
store upload, purchase, account login or provider request is authorized by this
document. Real-account acceptance is paused at the owner's request.

## Reproducible production JavaScript export

Run the tracked script from a clean canonical checkout, with a new absolute
output directory whose parent already exists:

```sh
node scripts/export-production-offline.cjs --output-dir /absolute/new/output
```

The script uses the installed Expo CLI and the four public environment settings
in `eas.json`'s production profile. It ignores ambient public variables and
dotenv files, disables telemetry/upload, and uses an output-owned fresh Metro
cache. It preserves existing output and shared caches. It exports iOS and Android
Hermes/assets and records source/tree/input hashes, bundle hashes and literal
checks for the official API and configured Sentry DSN. It never starts the app
or sends a Sentry event. The receipt does not contain the DSN value or credentials.

This fresh cache is necessary for the verified local preparation path: a cache-
reused export omitted the configured DSN, while the same source/profile exported
with a fresh owned cache included it on both platforms. Older optimized bundles
without this configuration receipt do not establish production-profile parity.

Remote EAS environment variables are not fetched by this script. Their OAuth
configuration, native dependency resolution and final signed binary still need
their own acceptance. A successful export does not prove OAuth or IAP behavior.

## Native and privacy preparation

The installed local `expo/template.tgz` was used with offline prebuild,
`--no-install`, no `--clean`, and dependency updates skipped. The previously
absent `ios/` and `android/` projects were generated in this checkout. Package,
app, EAS, lock and root privacy files remained byte-identical. No CocoaPods or
Gradle resolution, native compilation, signing or device operation occurred.

The generated iOS privacy manifest is semantically equal to both `app.json` and
the tracked `PrivacyInfo.xcprivacy`: eight collected-data categories, four
required-reason API categories, no tracking. Privacy/release/plugin tests cover
the generated manifest, scene lifecycle, deployment floor and Google scheme.

Authenticated ASC metadata read on 2026-10-17 differs from this source contract:

| Present only in source app manifest | Present only in ASC |
| --- | --- |
| Purchase History | Performance Data |
| Other User Content | Other Diagnostic Data |
| Product Interaction | |

These differences are not resolved by deleting source declarations or changing
ASC to mirror a file. The final native app's SDK manifests and collection,
retention/linkage, production runtime configuration and owner-reviewed store
declarations must agree. Production config includes Sentry; the wrapper enables
native crash/session support and tracing at 0.1. The installed RNSentry podspec
pins Sentry/HybridSDK 8.56.1, but no final resolved Pods/binary was produced here.

## Open release inputs

- Generated native version is 1.0.4 with default build/version-code 1. That number
  is not a release reservation. Read current remote counters before selecting a
  new exact release number; do not reuse ASC's historical 1.0.4/build27 as source
  evidence or infer a new number from it.
- The local production profile has no Google iOS client ID, so its generated
  URL schemes contain only `braavolabs`. Existing remote/provider configuration
  may differ; verify it through an authorized path before OAuth acceptance.
- Current EAS version-counter readback failed with an invalid bearer token.
  No login, credential replacement, version allocation or cloud build was made.
- Dependency/security HOLD remains; no audit retry, threshold change, override
  or additional dependency patch was performed.
- Current signed mobile packages, actual OAuth/session/tenant/companion flows,
  physical-device and sandbox IAP/restore, final privacy, listing captures and
  the explicit portfolio/store publication gates remain open.

Task evidence: `/Users/mustafakaankocak/Documents/Codex/2026-10-17/task-10/`.
Use the dated JSON receipts for exact source/config/output identities. The
128 Plans/billing source tests and the additional 44 native-preparation contract
tests are separate from real-account, native-store and physical-device evidence.
