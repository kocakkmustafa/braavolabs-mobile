# Store preparation draft — 2026-10-18

`listing-draft.json` contains source-based EN/TR App Store and Google Play copy,
release notes and private-review notes. It contains no reviewer credentials,
fixed prices, live purchase claims or new-sale offers for legacy plans. The only
new-sale SKU is `com.braavolabs.individual.monthly`; eight historical SKUs remain
restore-only. This is a local draft, not a portal update or accepted submission.

The English and Turkish iPhone descriptions state the minimum iOS version from
the Expo build properties in `app.json`. Update both descriptions when the target
changes. The signed build and published listing still require separate verification.

Validate the drafts with:

```sh
node scripts/check-store-preparation.cjs
node --test scripts/check-store-preparation.test.cjs
```

The checks bind the bundle ID and the draft version (never ahead of `app.json`), new-sale and restore-only IDs to source, enforce
localized field limits, count Apple keywords and review notes in UTF-8 bytes,
and reject unsupported prices, cross-store names and accidental release claims.
Limits were read on 2026-10-18 from Apple's [app information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information),
[platform version information](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)
and Google's [store listing reference](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en).

## Privacy evidence

`privacy-draft.json` joins the app's eight collected-data types with the three
types declared by the pinned [Sentry (sentry-cocoa) 9.29.3 manifest](https://raw.githubusercontent.com/getsentry/sentry-cocoa/9.29.3/Sources/Resources/PrivacyInfo.xcprivacy).
Crash Data overlaps, so the union has ten types. The native SDK already declares
Performance Data and Other Diagnostic Data; their absence from the app-only
manifest does not by itself require duplicating them there. Against the dated
2026-10-17 ASC snapshot, the three proposed additions are Purchase History,
Other User Content and Product Interaction. Existing diagnostic labels are
explained by this SDK input. Moving from the `Sentry/HybridSDK` 8.56.1 pod to the
sentry-cocoa 9.29.3 xcframework (Expo SDK 58 upgrade) left this source manifest
byte-identical (same SHA-256), so the declared types did not change.

This source/SDK inventory is not a final binary privacy report. The resolved
Pods graph, merged final app resources, actual collection/linkage/retention and
an owner-approved current ASC review remain required. Google Play's collection
and sharing questions also need their own runtime/vendor mapping; do not copy
Apple categories automatically. The validator checks draft coverage and version
binding, not legal compliance or actual runtime data transmission.

## Open gates and package preparation

Real-account acceptance is still paused by the owner. A current signed mobile
package, sandbox IAP/restore, exact release counter, review account/permissions,
screenshots from the accepted build and the portfolio/store publication gates
remain open. Public privacy/terms content could not be fetched by the text tool;
an authorized browser check of contact and policy content remains required.

Canonical offline native preparation generated code successfully, then stopped
while Hermes queried `central.sonatype.com` under the explicit network-denying
child sandbox. No Pods lock or unsigned archive was completed. Both common
native leases were released. No network-enabled retry or authentication change
was made. A later bounded native build needs its exact scope resolved; the old
build recipe is preparation evidence, not permission for a new heavy run.

## Store forms added 2026-10-27 (BRV-24)

- `play-data-safety-draft.json` — Google Play Data Safety answers mapped from
  source: ten collected types, nothing shared (service providers and
  user-initiated AI-provider transfers explained in `sharing.rationale`),
  encrypted in transit, in-app and web deletion. Each row names its code
  evidence. It is not a copy of the Apple labels.
- `iap-declaration-draft.json` — the one new-sale subscription
  (`com.braavolabs.individual.monthly`) with the console fields to create in
  both stores, and the restore-only list. Price, trial and subscription group
  are owner decisions and stay `PENDING_OWNER`; the client never hardcodes a
  price (`displayPrice` comes from the store).
- `play-closed-testing-plan.md` — 12 testers × 14 days on the Alpha track
  (last readback 8/12 on 2026-09-28).

`node scripts/check-store-preparation.cjs` now also binds these two JSON drafts
to `app.json` (package, version not ahead of it, permissions), `lib/iap.ts` (SKUs) and
`lib/notifications.ts` (push registration payload).

Source inventory findings at `0aca0b3` that shaped the forms:
- The push registration sent the user-set device name (often the owner's name)
  although the server never reads it. It now sends `null`; OS version is kept
  and declared as diagnostics.
- There are no analytics events in source. "Product Interaction" (Apple) and
  "App interactions" (Play) stay declared because Sentry automatic session
  tracking is on when a DSN is configured.
- `NSFaceIDUsageDescription` appears in the generated `ios/` Info.plist
  (expo-secure-store plugin default) although no biometric API is used. It is
  not a data type; check it on the final binary.

## Owner decisions recorded 2026-10-27 (K-13, K-14)

- **K-13 — AI-provider transfer is not "sharing" (Play Data Safety).** With a
  company key, Anthropic (system key) or Groq (a limited number of starter runs
  in workspaces without a subscription) processes prompts as Braavolabs'
  service provider;
  with BYOK, the prompt goes to the provider the user selected under the
  user's own key, which is a user-initiated transfer. Both paths are recorded
  in `play-data-safety-draft.json` `sharing.aiProviderTransfer` and, for App
  Privacy, in `privacy-draft.json` `aiProviderTransfer` (no new Apple
  category: prompts are already Other User Content, never used for tracking).
  The privacy policy must keep both paths in plain words. Platform `2205554`
  adds that text and drops the device name (the server stops storing it); it
  goes live with the BRV-15 deploy, so a readback stays an open check.
- **K-14 — Individual monthly price.** USD 19.99 per month, no free trial or
  introductory offer in the first release, App Store subscription group
  "Braavolabs" (`iap-declaration-draft.json`). The client still reads the
  price from the store. The website shows the same $19.99/month from platform
  `2205554` (live with BRV-15).

The validator now checks both decisions (`play.aiTransferDecision`,
`privacy.aiTransferDecision`, `iap.declaration.ownerDecision`) and that no
price is hardcoded in `lib/iap.ts` (`iap.declaration.clientAndPortal`).
