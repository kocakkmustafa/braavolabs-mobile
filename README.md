# Braavolabs Mobile

Companion app for [braavolabs.com](https://braavolabs.com) — monitor
your workspaces, workflows, approvals and risk events on the go.

> **Read + approve + steer, don't build.** Following the official
> Braavolabs design principle (`docs/DESIGN-BRIEF.md` §2.8 in the web
> repo), the mobile app scopes itself to monitoring + decisioning.
> Authoring (creating workspaces, editing pipelines, configuring
> integrations) stays on the web.

## New in v2

- **Run detail with mid-run control** — open a live run, watch its steps,
  **steer the agent** (inject guidance), and **answer an `ask_user`
  question** to resume it — all from your pocket.
- **Push deep-links** — a run notification opens straight to that run.
- **Offline / on-device mode** — Settings → Offline blocks AI-generation and
  agent-run requests. Account/workspace reads and allowed non-generative actions
  retain network access; push, telemetry, billing and updates are outside this
  control. A blocked AI request requires explicit per-request cloud consent.
  `lib/onDeviceLLM` provides a local inference interface, but this source does
  not include a native model binding. An EAS build alone does not add one.
- **Workspace terminology** + i18n across all 6 locales (en/tr/es/de/fr/ar).

## Stack

| Layer         | Choice                                        |
| ------------- | --------------------------------------------- |
| Framework     | Expo SDK 54 + React Native 0.81.5 (New Arch)    |
| Routing       | Expo Router (file-based, typed routes)        |
| Styling       | NativeWind v4 (Tailwind v3.4 compatible)      |
| State         | Zustand + Expo SecureStore persistence        |
| Networking    | Native `fetch` + typed `apiFetch` wrapper     |
| Live data     | Focus-aware polling (10–15s) + AppState pause |
| Push          | `expo-notifications` (APNs / FCM via Expo)    |
| Charts        | SVG via `react-native-svg` (no chart lib)     |
| Animations    | RN `Animated` (mesh drift, sheen, ping, …)    |
| Accessibility | `useReducedMotion` honors OS preference       |
| Observability | Sentry stub (lazy-load, opt-in via DSN env)   |
| UI            | Claude Design system (handoff bundle)         |
| Icons         | `@expo/vector-icons` (MaterialIcons)          |
| Fonts         | Space Grotesk + Inter (Google Fonts)          |
| Build / OTA   | EAS Build + Expo Updates                      |
| Privacy       | iOS Privacy Manifest declared in `app.json`   |

Design tokens live in `lib/theme.ts` + `tailwind.config.js`. Keep them
in sync when the brand evolves.

## Screens

```
(auth)
├── login
├── register
└── forgot-password

(tabs)               # bottom tab bar
├── index            # Command Center — dashboard
├── companies        # AI Companies list
├── workflows        # Pipelines + recent runs
├── approvals        # Pending spend / risk gates
└── more             # Drawer: drafts / risks / analytics / settings

companies/[id]       # Company detail (agents, pipelines, activity)
workflows/[id]       # Pipeline detail + run trigger
drafts/              # AI-generated outputs awaiting review
risks/               # Risk Shield event feed
analytics/           # Agent performance + tool usage + spend trend
settings/            # Profile, plan, sign out
settings/notifications  # Per-channel push toggles
```

## Setup

```bash
cd ventures/braavolabs/mobile

# 1. Install
pnpm install --frozen-lockfile

# 2. Point at your API (see lib/api.ts for the contract)
cp .env.example .env
#   EXPO_PUBLIC_API_URL=http://<your-mac-LAN-ip>:8080/api/v1
#   EXPO_PUBLIC_MOCK=1   # set to 0 once a real API is reachable

# 3. Run
pnpm start          # Metro for a compatible native development build
pnpm ios            # iOS simulator
pnpm android        # Android emulator
```

For real devices over the wire (push notifications, deep links, real
Expo Push tokens) you need an authorized signed native build. See
[MANUAL-DEPLOY.md](./MANUAL-DEPLOY.md) for provider and release gates.

## Live data & push

**Polling.** `lib/useFocusPoll.ts` re-runs each screen's fetcher on a
short interval — but only while the screen is focused AND the app is
foregrounded. Listens to `AppState`, pauses on background, resumes
on foreground. Tuned per screen:

| Screen       | Interval |
| ------------ | -------- |
| Dashboard    | 15s      |
| Workflows    | 12s      |
| Approvals (PENDING) | 10s |
| Approvals (history) | 60s |

Pull-to-refresh forces an immediate fetch on top of the schedule.

**Push notifications.** `lib/notifications.ts` requests permission
once the user is signed in, fetches an Expo push token, and POSTs it
to `/devices/push-token` so the backend can target this device. Tap
handling is wired in `lib/usePushNotifications.ts` — the data
payload's `kind` field deep-links to the right screen:

| `data.kind` | Route               |
| ----------- | ------------------- |
| `approval`  | `/(tabs)/approvals` |
| `risk`      | `/risks`            |
| `draft`     | `/drafts`           |
| `run`       | `/workflows/[id]`   |
| `company`   | `/companies/[id]`   |

Per-channel toggles live at `Settings → Notifications`. They sync
through `/devices/notification-prefs` so a toggle is honoured even if
the user signs in on another device.

**Backend endpoints** the mobile client expects (add to the API
package — currently mobile fails open if any are missing):

```
POST   /devices/push-token              { token, platform, deviceName, osVersion }
DELETE /devices/push-token              { token }
GET    /devices/notification-prefs      → { approvals, risks, runs, drafts }
PATCH  /devices/notification-prefs      { approvals?, risks?, runs?, drafts? }
```

## Design system

All colors, gradients and status mappings live in **two** places —
keep them in sync:

- `tailwind.config.js` — for utility classes (`bg-surface`,
  `text-primary`, `border-outline-variant`, …)
- `lib/theme.ts` — for raw values used by `LinearGradient`,
  `StyleSheet`, and dynamic colour swatches

Component primitives:

- `<GlassCard>` — translucent surface with native blur (mirrors
  `.glass-card` from web)
- `<MetricCard>` — KPI tile with icon, value, subtitle
- `<MeshBackground>` — three soft radial gradients (cyan / purple /
  cyan) per the web's `.mesh-bg::before`
- `<StatusDot>` — coloured dot with optional outward ping
- `<Button>` — primary (gradient), ghost, danger
- `<Icon>` — Material Symbols-compatible name → MaterialIcons
- `<Pill>` — labelled chip
- `<Toggle>` — animated brand-coloured switch (replaces RN's lime green)
- `<BarChart>` — horizontal SVG bars with gradient fills (analytics)
- `<SparkLine>` — quadratic-smoothed inline trend line (spend / runs)

## API contract

**Mobile Ask selection.** Automatic remains the default. The model picker
discovers tenant-configured provider/model pairs through
`GET /research/cascade/options` and requires `exact-single-v1` before applying
an explicit choice. Only advertised reasoning efforts are offered. Selected
questions go to `POST /research/cascade/selected`; a failure keeps the prompt
and choice, and never silently switches to Automatic. An older server shows
an unsupported state; the user can explicitly apply Automatic. Choices are
transient per signed-in session. No provider credentials reach the phone.

The accepted backend contract is
[`platform/docs/cascade-selection.md`](../platform/docs/cascade-selection.md),
implemented locally at platform `baa2d42de16582630ed69f63d232d647590bc200`.
This source integration does not imply those endpoints are deployed. Local
acceptance covers decoder, client, actual screen/picker closures and synthetic
localhost HTTP; native rendering and live-provider acceptance remain separate.

`lib/api.ts` follows the same backend contracts as the web client, with
mobile-specific adapters for the endpoints consumed here. Keep shared
response shapes aligned when the backend changes.

The base URL comes from `EXPO_PUBLIC_API_URL`. Auth tokens persist via
Zustand + Expo SecureStore (Keychain on iOS, EncryptedSharedPreferences
on Android).

## Folder layout

```
.
├── app/                          # Expo Router file-based routes
│   ├── (auth)/                   # Stack — login, register, forgot
│   ├── (tabs)/                   # Bottom-tab routes (5 tabs)
│   ├── companies/[id].tsx        # Detail (pause / resume / archive)
│   ├── workflows/[id].tsx        # Detail (run trigger + step tracker)
│   ├── drafts/index.tsx          # Approve + Publish actions
│   ├── risks/index.tsx           # Severity-coded list + flash on new
│   ├── analytics/index.tsx       # Spend sparkline + agent + tool bars
│   ├── settings/                 # Profile, billing, notifications
│   ├── _layout.tsx               # Fonts, splash, push, observability
│   └── index.tsx                 # Splash → redirect (auth or tabs)
├── components/                   # 22 design-system primitives
├── lib/
│   ├── api.ts                    # Mirrors web's lib/api.ts + mock layer
│   ├── store.ts                  # Zustand + SecureStore persist
│   ├── theme.ts                  # Design tokens (source of truth)
│   ├── notifications.ts          # Expo Push token + tap deep-links
│   ├── usePushNotifications.ts   # Lifecycle hook (mount in root)
│   ├── useFocusPoll.ts           # Focus-aware polling helper
│   ├── useReducedMotion.ts       # OS accessibility flag
│   ├── observability.ts          # Sentry wrapper (lazy-loaded)
│   ├── useAuthGuard.ts           # Redirect on missing JWT
│   ├── secureStorage.ts          # SecureStore ↔ Zustand adapter
│   ├── timeAgo.ts / format.ts    # Shared utilities
├── assets/                       # PNG icons + splash
├── PrivacyInfo.xcprivacy         # iOS App Store privacy manifest (XML reference)
├── global.css                    # Tailwind base
├── tailwind.config.js            # Design tokens
├── app.json                      # Expo + privacy manifest (JSON)
├── eas.json                      # Build + submit profiles (dev/preview/production)
├── DEPLOY.md                     # 6-stage runbook (backend → store)
├── babel.config.js
├── metro.config.js
└── tsconfig.json
```

## What's intentionally not here

- **Company creation** — the build flow asks 2-3 clarifying questions
  via Claude; that conversational UX is a desktop concern
- **Pipeline editing** — drag-to-reorder, step config — desktop
- **Integration credential entry** — encrypted at rest, BYOK keys
  stay on desktop
- **A/B test configuration, webhook templates** — admin surface, web

Mobile gets the lightweight, glance-able read view. Run a workflow,
approve a spend, scan recent activity, and bounce.

## Troubleshooting

Boot issues that have been resolved (kept here so they don't bite us
again on a fresh clone):

| Symptom | Root cause | Fix |
| --- | --- | --- |
| `Cannot find module 'react-native-worklets/plugin'` | `nativewind ^4.1` auto-bumped to 4.2.3 which expects Reanimated 4's worklets package; the former SDK52 stack used RN0.76 + Reanimated3.16 | Pin `"nativewind": "4.1.23"` (exact, no caret) in `package.json` |
| `Unable to resolve "react-native-css-interop/jsx-runtime"` | pnpm strict isolation hides transitive deps of nativewind from Metro's resolver | `.npmrc` with `node-linker=hoisted`, then `rm -rf node_modules && pnpm install` |
| `Cannot find module @babel/runtime/helpers/interopRequireDefault` | Babel-transformed code references `@babel/runtime` helpers but it's not a direct dep | `pnpm add @babel/runtime` |
| `Attempted to navigate before mounting the Root Layout` | Calling `router.replace()` inside a `useEffect` on the very first render fires before the Slot/Stack is mounted | Use `<Redirect href={...}>` declaratively (see `app/index.tsx`) |
| Bundling stuck / weird stale errors after a dependency change | Metro cache still serving the old graph | `pnpm start --clear` (the `--clear` flag busts the transform cache) |

If `expo doctor` recommends version bumps for `@expo/vector-icons` or
`react-native`, those are advisory and currently safe to ignore; the current SDK54/RN0.81.5 set is pinned in the lockfile. Recheck the
exception against Expo Doctor and native builds before changing it.

## Deploy

End-to-end deploy steps live in **[MANUAL-DEPLOY.md](./MANUAL-DEPLOY.md)** —
Provider actions, signed builds and publication require separate authorization.
Quick cheat:

| Goal                    | Command(s)                                          |
| ----------------------- | --------------------------------------------------- |
| Local native development     | `pnpm start` (Mac LAN IP in `.env`)                 |
| Internal preview build  | `eas login && eas init && eas build -p ios --profile preview` |
| Production iOS submit   | `eas build -p ios --profile production && eas submit -p ios`  |
| OTA hotfix (no review)  | `eas update --branch production -m "fix: …"`        |
| TypeScript health check | `pnpm lint`                                         |

## Licensing

Source-available, all-rights-reserved during early access. Aligned
with the web project's licensing — see the root repo for details.
