# On-device Gemma (offline inference)

Offline / on-device inference for the mobile companion. The **UX + preference
plumbing is shipped** (`Settings → Offline`, persisted `offlineMode`, the
`lib/onDeviceLLM` seam). Only the native model binding is deferred to a
standalone build — it cannot live in Expo Go / `tsc` / web.

## What's already wired
- `lib/store.ts` — `offlineMode` preference (persisted, survives logout).
- `lib/offlineRouting.ts` — **pure routing decision** (E8): blocks
  server-orchestrated runs when offline, routes single-shot helpers on-device
  (or honest cloud-with-warning), infra always cloud. Node-unit-tested.
- `lib/api.ts` — `apiFetch` **choke-point** now consumes `offlineMode` (via a
  boot-wired accessor, no circular import) so the toggle is no longer a no-op;
  server-runs throw `OfflineBlockedError`. AI consent (Apple 5.1.2(i)) also
  gates explain + the ask_user answer.
- `lib/onDeviceLLM.ts` — backend-registration seam. `isOnDeviceAvailable()`
  is false until a native build calls `registerOnDeviceBackend(...)`, so every
  caller falls back to the cloud BYOK router with zero native dependency.
- `app/settings/offline.tsx` — toggle, availability state, model catalogue.
- i18n: `offline.*` + `settings.offline*` across all 6 locales.

## Native integration (standalone EAS build only)
1. **Add the runtime.** `react-native-executorch` (Software Mansion; the
   E8-chosen runtime) + `@react-native-executorch/expo-resource-fetcher` for
   runtime model download — *not* in Expo Go; requires a config plugin + custom
   dev client.
   ```bash
   pnpm add react-native-executorch @react-native-executorch/expo-resource-fetcher
   ```
   Add its config plugin to `app.json` › `expo.plugins`. Bump
   `expo-build-properties` (executorch is New-Arch-only, iOS 17 / Android 13).
2. **Write the adapter** at `lib/onDeviceLLM.native.ts` implementing
   `OnDeviceBackend` (ready/generate/unload) over the package's API, then call
   `registerOnDeviceBackend(adapter)` from `app/_layout.tsx`'s top-level effect.
   Metro picks `.native.ts` only in device builds, so `tsc`/web stay clean.
3. **Ship the model.** A small capable Gemma (`.pte` for executorch) is the
   ship default (~1.3–1.5 GB); download on first enable (not bundled — keeps
   the IPA/APK small). Add the Gemma **NOTICE** + Prohibited-Use pass-through
   in-app (planned native phase) so shipping/downloading weights is license-compliant.
4. **Build:** use the MOCK=0 physical-device profile (planned native phase:
   `development-device` — the existing `development` profile forces
   `ios.simulator` + `EXPO_PUBLIC_MOCK=1`, unusable for a real on-device test).
   `eas build --profile development-device --platform ios` (and android). Verify
   on a PHYSICAL device (simulator lacks the NPU/accelerator path).

## Verify on device
- `Settings → Offline` shows **"On-device model ready"** (arc/ready state —
  Forge has no green) once the adapter is registered.
- Toggle on → trigger an explain/draft action → confirm no network egress
  (Charles/Proxyman) and a sensible Gemma completion.
- Toggle off → `unloadOnDevice()` frees memory; requests resume via cloud.

## Notes
- Keep generation single-shot + cancellable (`AbortSignal`) — the companion
  surface is draft/summarise, not long agent loops.
- `offlineMode` is a device preference; it is intentionally **not** synced to
  the server and survives logout.
