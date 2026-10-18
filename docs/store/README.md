# Store preparation draft — 2026-10-18

`listing-draft.json` contains source-based EN/TR App Store and Google Play copy,
release notes and private-review notes. It contains no reviewer credentials,
fixed prices, live purchase claims or new-sale offers for legacy plans. The only
new-sale SKU is `com.braavolabs.individual.monthly`; eight historical SKUs remain
restore-only. This is a local draft, not a portal update or accepted submission.

Validate the drafts with:

```sh
node scripts/check-store-preparation.cjs
node --test scripts/check-store-preparation.test.cjs
```

The checks bind bundle/version, new-sale and restore-only IDs to source, enforce
localized field limits, count Apple keywords and review notes in UTF-8 bytes,
and reject unsupported prices, cross-store names and accidental release claims.
Limits were read on 2026-10-18 from Apple's [app information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information),
[platform version information](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)
and Google's [store listing reference](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en).

## Privacy evidence

`privacy-draft.json` joins the app's eight collected-data types with the three
types declared by the pinned [Sentry/HybridSDK 8.56.1 manifest](https://raw.githubusercontent.com/getsentry/sentry-cocoa/8.56.1/Sources/Resources/PrivacyInfo.xcprivacy).
Crash Data overlaps, so the union has ten types. The native SDK already declares
Performance Data and Other Diagnostic Data; their absence from the app-only
manifest does not by itself require duplicating them there. Against the dated
2026-10-17 ASC snapshot, the three proposed additions are Purchase History,
Other User Content and Product Interaction. Existing diagnostic labels are
explained by this SDK input.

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
