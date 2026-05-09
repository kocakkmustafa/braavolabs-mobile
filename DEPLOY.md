# Braavo Mobile — Deploy Runbook

End-to-end deploy steps. Numbered so you can stop after any step and pick
up the next session without losing place.

---

## Stage 0 · One-time prerequisites

Install once on your Mac, never again:

```bash
# Expo CLI (if not installed)
npm install -g eas-cli

# Sentry CLI (only when you wire crash reporting in stage 4)
brew install getsentry/tools/sentry-cli
```

Make sure you have:
- Apple Developer account ($99/yr) — for TestFlight + App Store
- Google Play Console account ($25 one-time) — for Play Store
- Expo account (free) — for EAS Build / Update / Submit

---

## Stage 1 · Backend migration (LOCAL test, ~3 min)

The mobile app's push pipeline expects two new tables (`devices`,
`notification_prefs`) plus four routes and three event hooks. The
schema change + migration SQL are already written; you just apply.

```bash
cd "/Users/mustafakaankocak/Documents/YULAlab-AI/Projects/Web Sites/braavoolabs.com"

# 1. Boot the local DB
open -a Docker            # if not already running; wait ~30-60s
docker compose -f ENV/compose.yaml up -d

# 2. Regenerate Prisma client (picks up Device + NotificationPref models)
pnpm --filter @ai-company-os/db generate

# 3. Apply the migration
pnpm db:migrate
# Prompt: "Apply pending migrations? > yes"
# Should report: "20260507_add_devices_and_notification_prefs · applied"

# 4. Restart the API so the new /devices/* routes are mounted
pnpm dev
# Or in production, redeploy via your usual CI flow (GitHub Actions → Lightsail).
```

**Verify it worked** — hit the new endpoint with a valid JWT:

```bash
curl -s -X POST http://localhost:8080/api/v1/devices/push-token \
  -H "Authorization: Bearer $(cat ~/.braavo-jwt)" \
  -H "Content-Type: application/json" \
  -d '{"token":"ExponentPushToken[test]","platform":"ios","deviceName":"sim","osVersion":"26.2"}'
# Expected: {"success":true}
```

---

## Stage 2 · EAS init + preview build (~30 min, one-time setup)

```bash
cd "/Users/mustafakaankocak/Documents/YULAlab-AI/Projects/Apps/Braavo"

# 1. Log in (opens browser if needed)
eas login

# 2. Init the project — this:
#    - Generates a real EAS projectId
#    - Patches app.json: extra.eas.projectId + owner + updates.url
#    - Replaces the REPLACE_AFTER_… placeholders we left for you
eas init

# 3. (Optional) Verify the patch
grep -A2 "projectId" app.json
# Should show your real id, not REPLACE_AFTER_…

# 4. Build a preview IPA + APK — runs on EAS cloud, ~15-20 min
eas build --profile preview --platform ios
eas build --profile preview --platform android
# When done you get a QR + a https://expo.dev/… link.
# Open the link on your phone, install. No App Store needed.
```

Once installed, the app gets **real Expo Push tokens** (not the dev-mode
"no projectId" error you'd see in Expo Go). Backend pushes via the hooks
we wired in Stage 1 will land on your phone.

---

## Stage 3 · Production assets (designer task, ~1 day)

Before App Store submission, replace the placeholder PNGs:

| File                         | Size       | Note                                    |
| ---------------------------- | ---------- | --------------------------------------- |
| `assets/icon.png`            | 1024×1024  | Square, no transparency, no rounded     |
|                              |            | corners (iOS adds them).                |
| `assets/adaptive-icon.png`   | 1024×1024  | Foreground only, transparent bg, safe   |
|                              |            | zone is centre 66%.                     |
| `assets/splash.png`          | 1284×2778  | Centre-cropped logo, transparent or     |
|                              |            | `#0a0d14` background.                   |
| `assets/favicon.png`         | 48×48      | Web only.                               |

The brand mark to use: hammered knight helmet from `components/HelmetLogo.tsx`
(SVG source) — export from Figma at the sizes above.

---

## Stage 4 · Crash reporting + analytics (~30 min)

```bash
cd "/Users/mustafakaankocak/Documents/YULAlab-AI/Projects/Apps/Braavo"
pnpm add @sentry/react-native posthog-react-native
```

Create `lib/sentry.ts`:

```ts
import * as Sentry from "@sentry/react-native";
Sentry.init({
  dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
  enableInExpoDevelopment: false,
  debug: false,
});
export { Sentry };
```

Wrap `app/_layout.tsx`:

```tsx
import { Sentry } from "../lib/sentry";
export default Sentry.wrap(RootLayout);
```

Add `EXPO_PUBLIC_SENTRY_DSN=…` to `eas.json` build profiles.

---

## Stage 5 · TestFlight submission (~1-2 days incl. Apple review)

```bash
# 1. Build a production IPA
eas build --profile production --platform ios

# 2. Submit to App Store Connect (requires Apple credentials in eas.json)
eas submit --profile production --platform ios

# 3. In App Store Connect web UI:
#    - Add internal testers (your email is auto-included)
#    - Apple does a 1-2 day "Beta App Review" on your first build
#    - Subsequent builds skip review for the same testers
```

For Android closed testing:

```bash
eas build --profile production --platform android
eas submit --profile production --platform android
# Play Console: Set up Internal Testing track
```

---

## Stage 6 · Public launch (~1 week incl. App Store review)

1. **App Store Connect listing** (App Information):
   - Display name: `Braavo`
   - Subtitle: `AI Operations Sentinel` (max 30 chars)
   - Categories: Productivity, Business
   - Age rating: 4+
   - Privacy Policy URL: `https://braavolabs.com/privacy`
   - Support URL: `https://braavolabs.com`
   - Marketing URL: `https://braavolabs.com`

2. **Screenshots** (at minimum):
   - iPhone 6.7" (Pro Max): 5 screenshots from real device or simulator
   - iPad 12.9" (if supportsTablet stays true): 3 screenshots

3. **Privacy questionnaire**:
   - Identifiers: Yes (push tokens) → not linked, used for app functionality
   - Diagnostics: Yes (crash logs via Sentry) → not linked, used for app functionality
   - All other categories: No

4. **Privacy manifest** (`ios/Braavolabs/PrivacyInfo.xcprivacy`) —
   EAS generates a stub; declare any third-party SDKs Apple requires
   (UserDefaults reason, Keychain reason — both required).

5. **Submit for App Review** — typically 1-3 days, sometimes same-day.

---

## Day-2 ops

```bash
# Push an OTA JS update (no store review needed for non-native changes)
eas update --branch production --message "fix: dashboard polling cadence"

# Bump version + native build (when you change native deps)
# 1. app.json: bump "version"
# 2. eas build --profile production --platform ios --auto-submit

# Inspect Expo Push delivery for a token
curl https://exp.host/--/api/v2/push/getReceipts \
  -H "Content-Type: application/json" \
  -d '{"ids":["RECEIPT-ID-FROM-PUSH-RESPONSE"]}'
```

---

## What's intentionally not in this app

- Company creation flow (web only — needs the AI clarification loop)
- Pipeline / agent editing (web only — drag-drop UX)
- Integration credential entry (web only — security boundary)
- Billing / Stripe checkout (web only — Apple takes 30% if in-app)

Mobile is the **read + approve companion**. Anything write-heavy or
financial stays on web by design.

---

## Quick smoke test before any release

```bash
cd "/Users/mustafakaankocak/Documents/YULAlab-AI/Projects/Apps/Braavo"
pnpm lint            # tsc --noEmit
pnpm start --clear   # Metro fresh, then exercise:
#   1. Login with real creds → Dashboard renders, "Live · updated" ticks
#   2. Tap a company → detail loads, Pause/Archive both work
#   3. Approvals tab → approve/reject closes the row
#   4. More → Notifications → toggle a channel, kill app, reopen → toggle persisted
```
