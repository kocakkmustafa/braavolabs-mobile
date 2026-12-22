# Dependency compatibility patches

Two patches remain after the Expo SDK 58 / React Native 0.88 upgrade (BRA-103).

`expo-speech-recognition@3.1.3.patch` (MOB-BUILD): Expo modules core 58 changed
`Promise.resolver` to a JavaScriptValue closure, so the iOS module no longer compiled
(`ExpoSpeechRecognitionModule.swift`, six permission calls). The patch passes
`promise.legacyResolver`, the documented bridge for `EXPromiseResolveBlock`. Remove it
when expo-speech-recognition is upgraded to a release built for SDK 58 (58.x exists).

`postcss-selector-parser@7.1.6.patch` computes the keyframes-percentage test once per
word instead of once per class marker, which keeps digit-prefixed flat selectors
linear. `lib/dependencySecurity.test.ts` ("keeps digit-prefixed flat selectors linear")
measures it. Remove the patch when the supported nativewind/tailwind chain resolves a
parser release that already contains this change.

Patches removed in BRA-103:

- `decode-uri-component@0.5.1.patch`: Expo Router 58 no longer depends on
  `query-string`, so the decoder is no longer in the tree (and its override is gone).
  `lib/urlDecodeSafety.test.ts` was removed with it.
- `metro@0.83.3.patch` and `metro@0.83.7.patch`: the Metro that ships with SDK 58
  (0.88.x) reads asset dimensions with its own `src/lib/imageSize` instead of the
  `image-size` package; the `image-size` override is gone. `lib/imageSizeSafety.test.ts` still checks the installed Metro
  against malformed image buffers and passes without a patch.
- `react-native-reanimated@4.1.7.patch` (Android CMake/worklets linking): Reanimated 4.7.x
  is a different release line. Its Android build was NOT verified here (no native
  builds in this change); confirm on the H1 Android build and re-add a patch only if
  the build fails.
