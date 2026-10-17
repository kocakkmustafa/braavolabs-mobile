# Manual Deploy — Remaining Steps

Current preparation: see [2026-10-17 local release preparation](docs/release/2026-10-17-local-preparation.md) for the verified offline export command, generated native/privacy parity and remaining gates. The deployment/build/submit commands below are historical references; they do not authorize a new paid run, backend deployment or store upload. Backend production acceptance remains closed.

Historical local preparation (2026-09-22): source tests, dependency audit and
iOS/Android JavaScript exports passed. Native acceptance is tracked separately
in the portfolio evidence. Provider state, reviewer account validity, store
metadata and signed distribution have not been revalidated. The older steps
below are an operator reference, not completion evidence.

Keep reviewer passwords in the approved secret store or the private store
reviewer-access field, never in repository documentation. An earlier revision
of this document contained a reviewer password. Its validity and rotation must
be checked by the account owner before submission; no account mutation occurred
during local preparation.

---

## 2026-10-15 · Candidate and release gates

The Simulator-tested source was `1bca74fbd819f6cfc36da5704e8b3a52d45e4214`
(tree `5384bde671ebe132acbc115ebc383fa5f32d4333`), on
`consolidation/mobile-5384bde6`. Remote main is `b62a1bb8c95b26ee77fd5aee2bb593dfd2f4d8e0`;
it is an ancestor, with 59 changed paths to that historical candidate. Preserve the local
commit and review its complete delta together. Replacing only package/app/lock
with remote versions would break the tested configuration/source pairing;
auth, locale, notification and OAuth source changes belong to the same candidate
review.

The later 2026-10-15 dependency preparation starts from local commit
`39df549ac9c920f414a7eae78d45b96f6d1991e0`. It selects compression **1.8.2**,
source-map-js **1.2.2**, shell-quote **1.11.0**, and postcss-selector-parser
**7.1.6**, retaining Expo **54.0.37**, React Native **0.81.5**, NativeWind
**4.1.23**, and the existing Metro/Reanimated patches. Its lock SHA-256 is
`60cbc28c57ad4dc116f41f0d44f36076c7c422ee97ec4e42817b479356e64f08`.
An additional pnpm patch computes selector-parser's keyframe-percentage regex
once per word; 7.1.6 otherwise repeats it for every class marker and remains
quadratic for digit-prefixed flat selectors. This patch preserves parser APIs
and percentage handling, and is covered by dependency regression tests.
Audit still fails on node-forge **1.4.0**, braces **3.0.3** (HIGH), and
sprintf-js **1.0.3** (MODERATE); no patched upstream release is available for
those findings. No advisory suppression or audit-threshold change was applied.

This dependency graph is a separate source candidate. The previous Simulator
binary and screenshots do not validate it. Record its final commit/tree and
obtain fresh native/binary/provider acceptance before publication.

- [ ] Review the complete remote-to-candidate diff and keep dependency/security
  HOLDs explicit. A previous audit is not a fresh security clearance.
- [ ] Bind source commit/tree, `package.json`, `app.json`, lock SHA, installed
  dependency graph, SDK, build configuration and final binary in one receipt.
- [ ] The 2026-10-13 normal-signing Simulator mock cold-reopen PASS belongs to
  that historical source/binary only (see the [dated QA report](/Users/mustafakaankocak/Documents/Codex/2026-10-13/task-4/RESUME-REPORT.md)). It does not
  establish real-account, OAuth, IAP, production or physical-device acceptance.
- [ ] Capture listing screens from the final accepted build, per platform and
  EN/TR locale. Record source/build, actual pixel dimensions, screen purpose,
  SHA and synthetic-data status; review the actual images.
- [ ] Reconcile provider privacy/Data Safety, account deletion, reviewer access,
  product IDs/prices, entitlement and restore behavior with the final binary.
- [ ] Obtain the separately authorized publication step after these gates.
  The historical commands below are references, not instructions to run now.

## 0 · One-time prerequisites (10 min)

```bash
# CLIs
npm install -g eas-cli                 # if not installed
brew install --cask android-platform-tools   # for SHA-1 fingerprint
```

Accounts (already provisioned, just confirm you can sign in):

- Apple Developer (Team `MUSTAFA KAAN KOÇAK`, $99/yr)
- Google Play Console (Personal account, $25 one-time)
- Expo (free, used for EAS Build / Submit)
- GitHub (Personal Account Token with `write:packages` if you intend to deploy the UI by hand)

---

## 1 · Build (20 min wall time + cloud time)

```bash
cd "/Users/mustafakaankocak/Documents/YULAlab-AI/ventures/braavolabs/mobile"

eas whoami                # confirm signed in
expo-doctor               # should report 17/17 pass — investigate anything red

# Production build, both platforms in parallel
eas build --platform all --profile production
```

Wait for both `iOS .ipa` and `Android .aab` URLs in the EAS dashboard.

---

## 2 · UI deploy (5 min) — unblocks `/legal/account-deletion`

The latest UI commits (`feat(legal): account-deletion` + `feat(observability): wire @sentry/nextjs`) are pushed but GitHub Actions billing is paused, so CI didn't run them. Two options:

**Option A — gh CLI refresh (recommended)**

```bash
gh auth refresh -s write:packages   # 2-factor prompt on your phone
```

Then ping me and I'll run the build → ghcr push → SSH `docker compose pull && up -d` flow from this conversation.

**Option B — Re-enable GitHub Actions billing** and let CI auto-deploy.

Either way: after deploy, verify `https://braavolabs.com/legal/account-deletion` returns 200. That URL is already wired into Apple's "User Privacy Choices URL" and the Play Console Data Safety form, so it must be live before review.

---

## 3 · Submit to stores (5 min)

```bash
eas submit --platform ios --latest       # → TestFlight
eas submit --platform android --latest   # → Play Internal track
```

---

## 4 · Android OAuth Client ID (3 min, after Android build)

Apple, Google and GitHub sign-in require their respective provider configuration and real-device acceptance. GitHub also needs `EXPO_PUBLIC_GITHUB_CLIENT_ID`; a successful build alone does not verify OAuth.

```bash
# Get the SHA-1 from EAS
eas credentials              # → Android → Production → Keystore → SHA-1

# Create the OAuth client
# https://console.cloud.google.com/apis/credentials?project=gen-lang-client-0228037146
# → "Create Credentials" → OAuth client ID → Android
# Package: com.braavolabs.mobile
# SHA-1:  <paste>
# → Copy the new Client ID, set it in two places:
```

- Mobile `.env`: `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID=<client-id>` (configure the same public variable in the authorized EAS build environment).
- Lightsail prod `.env`: `GOOGLE_ANDROID_CLIENT_ID=<id>`, then `docker compose restart api`

---

## 5 · Apple Review Screenshot (5 min, after iOS build)

Capture the actual in-app purchase screen for each product being submitted.
Confirm each screenshot and its review notes match that product; do not assume
one generic image covers all products. Retrieve reviewer credentials only from
the approved secret store. Follow the current App Store Connect review form and
[Apple In-App Purchase reference](https://developer.apple.com/help/app-store-connect/reference/in-app-purchases-and-subscriptions/in-app-purchase-information).

These review attachments are separate from public listing screenshots. The old
640×920 instruction was not a current general listing requirement. No purchase,
restore or review upload has been performed by this local preparation.

---

## 6 · Play Console subscription creation (15 min, after Android AAB upload)

The form only unlocks once at least one AAB is sitting in the Internal track.

For each of the six products, in `Monetization → Products → Subscriptions`:

| Product ID | Display name | Base monthly | Yearly (20% off) |
|------------|--------------|--------------|------------------|
| `com.braavolabs.creator.monthly`  | Creator             | $19.00 | — |
| `com.braavolabs.creator.yearly`   | Creator (Annual)    | — | $182.40 |
| `com.braavolabs.pro.monthly`      | Pro                 | $39.00 | — |
| `com.braavolabs.pro.yearly`       | Pro (Annual)        | — | $374.40 |
| `com.braavolabs.business.monthly` | Business            | $99.00 | — |
| `com.braavolabs.business.yearly`  | Business (Annual)   | — | $950.40 |

All six belong to subscription group `Braavolabs Pro Plans`. Descriptions are the same as App Store Connect (Apple side already filled).

---

## 7 · Store listing graphics (local assets; upload/readback pending)

| Asset | Spec | Location |
|-------|------|----------|
| App icon (Play) | 512×512 PNG | `assets/play-icon-512.png` |
| Feature graphic | 1024×500 PNG | `assets/play-feature-graphic.png` |
| Phone screenshots (min 2) | 1080×1920+ | Capture from simulator after build |
| 7" tablet screenshots (min 1) | 1200×1920 | Same |
| 10" tablet screenshots (min 1) | 1600×2560 | Same |

As checked against [Apple screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications)
on 2026-10-15, each device-size set accepts 1–10 images with no alpha channel.
The required iPhone group is Dynamic Island (medium display), with portrait
1179×2556 or 1206×2622 (or their landscape transposes). For this app,
`supportsTablet: true` also requires the iPad 13-inch group: portrait 2064×2752
or 2048×2732 (or landscape transposes). Check the current form before upload;
the previous fixed 6.7-inch/12.9-inch, minimum-three instruction is superseded.
Do not resize an old fixture screenshot to imply a new build/device test.

---

## 8 · Real-device smoke test (20 min)

Install via TestFlight (iOS) and Play Internal (Android), then walk through:

- Sign in with Apple / Google / GitHub (cycle all three)
- Sign in with the dedicated reviewer account using credentials obtained from the approved secret store.
- Tap into Aurora Coffee Co, open the Outbound Wholesale Reps pipeline, kick off a manual run
- Approve the pending $850 LinkedIn spend
- Subscribe to the Creator tier via the StoreKit / Play Billing sheet (use a sandbox tester on iOS, license tester on Android)
- Push notification: trigger a run completion and confirm the device receives it within ~30 seconds

If anything fails, the API logs are at `ssh ubuntu@63.180.74.27 "sudo docker logs aicos-api --tail 200"`.

---

## 9 · Reviewer-facing notes (already in App Store Connect / Play Console)

For convenience when you talk to a reviewer or want to test as one yourself:

- **Reviewer access**: retrieve the authorized account from the approved secret store; revalidate access before submission.
- **Password**: maintained only in the approved secret store and private reviewer-access field.
- **Tenant plan**: Business (all features unlocked)
- **Pre-seeded content**: 3 sample companies (Aurora Coffee Co, Helio Skincare, Forge Fitness Apparel), 5 pipelines, 5 runs (3 completed + 2 awaiting approval), 2 pending approvals ($1,200 influencer campaign + $850 LinkedIn tooling)

---

## Optional polish

These don't gate the store submission but improve the prod posture:

- DMARC `rua` currently points at `dmarc_rua@onsecureserver.net` (a third-party aggregator). Point it at `dmarc@braavolabs.com` for first-party visibility.
- Add a CAA DNS record (`0 issue "letsencrypt.org"`) to restrict who can issue certs.
- Set the `UI_SENTRY_DSN` GitHub Actions secret so the UI bundle reports to its own Sentry project (currently falls back to the shared API DSN — works, but mixes streams).
