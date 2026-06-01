# Phase 4 — On-device Gemma (Pillar 6)

Offline / on-device inference for the mobile companion. The **UX + preference
plumbing is shipped** (`Settings → Offline`, persisted `offlineMode`, the
`lib/onDeviceLLM` seam). Only the native model binding is deferred to a
standalone build — it cannot live in Expo Go / `tsc` / web.

## What's already wired (this branch)
- `lib/store.ts` — `offlineMode` preference (persisted, survives logout).
- `lib/onDeviceLLM.ts` — backend-registration seam. `isOnDeviceAvailable()`
  is false until a native build calls `registerOnDeviceBackend(...)`, so every
  caller falls back to the cloud BYOK router with zero native dependency.
- `app/settings/offline.tsx` — toggle, availability state, model catalogue.
- i18n: `offline.*` + `settings.offline*` across all 6 locales.

## Native integration (standalone EAS build only)
1. **Add the runtime.** `react-native-ai` (LiteRT-LM bindings) — *not* in
   Expo Go; requires a config plugin + custom dev client.
   ```bash
   npx expo install react-native-ai
   ```
   Add its config plugin to `app.json` › `expo.plugins`. Bump
   `expo-build-properties` if a min iOS/Android SDK is required.
2. **Write the adapter** at `lib/onDeviceLLM.native.ts` implementing
   `OnDeviceBackend` (ready/generate/unload) over the package's API, then call
   `registerOnDeviceBackend(adapter)` from `app/_layout.tsx`'s top-level effect.
   Metro picks `.native.ts` only in device builds, so `tsc`/web stay clean.
3. **Ship the model.** Gemma 3n **E2B** (~1.4 GB) is the ship default;
   download on first enable (not bundled — keeps the IPA/APK small). **E4B**
   (~2.8 GB) optional for high-memory devices. MediaPipe LLM Inference is
   **deprecated** — use LiteRT-LM.
4. **Build:** `eas build --profile development --platform ios` (and android).
   Verify on a physical device (simulator lacks the NPU/accelerator path).

## Verify on device
- `Settings → Offline` shows **"On-device model ready"** (green) once the
  adapter is registered.
- Toggle on → trigger a draft/summarise action → confirm no network egress
  (Charles/Proxyman) and a sensible Gemma completion.
- Toggle off → `unloadOnDevice()` frees memory; requests resume via cloud.

## Notes
- Keep generation single-shot + cancellable (`AbortSignal`) — the companion
  surface is draft/summarise, not long agent loops.
- `offlineMode` is a device preference; it is intentionally **not** synced to
  the server and survives logout.
