# Manual Deploy — Remaining Steps

Current local preparation (2026-09-22): source tests, dependency audit and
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

Apple wants one screenshot of the subscription paywall per product. The same image is accepted for all six.

1. Open the build in the iOS simulator (or a real iPad Pro 12.9").
2. Sign in with the dedicated reviewer account using credentials retrieved from the approved secret store.
3. Settings → Plans → tap any tier to reach the StoreKit paywall.
4. ⌘+S in the simulator (or device screenshot) — save as PNG, min 640×920.
5. In App Store Connect → each of the six subscriptions → Review Information → upload the same file.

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

## 7 · Store listing graphics (already produced, just upload)

| Asset | Spec | Location |
|-------|------|----------|
| App icon (Play) | 512×512 PNG | `assets/play-icon-512.png` |
| Feature graphic | 1024×500 PNG | `assets/play-feature-graphic.png` |
| Phone screenshots (min 2) | 1080×1920+ | Capture from simulator after build |
| 7" tablet screenshots (min 1) | 1200×1920 | Same |
| 10" tablet screenshots (min 1) | 1600×2560 | Same |

Apple needs separate screenshot sets for iPhone 6.7" and iPad 12.9" (min 3 per).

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
