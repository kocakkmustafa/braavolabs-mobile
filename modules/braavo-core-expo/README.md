# Candidate 2: Expo Modules + UniFFI Swift/Kotlin bindings

Skeleton only; nothing here is built by CI.

Device-host steps:

1. Build the static/dynamic libraries per target (`cargo build -p braavo-core-ffi --release --target <triple>`;
   iOS: `aarch64-apple-ios`, `aarch64-apple-ios-sim`; Android: `aarch64-linux-android` and friends via `cargo ndk`).
2. Generate bindings: `uniffi-bindgen generate --library <lib> --language swift|kotlin --out-dir <dir>`.
3. Put `braavo_core_ffi.swift` + xcframework under `ios/`, the Kotlin file and `jniLibs/<abi>/libbraavo_core_ffi.so` under `android/`.
4. Call from JS: `requireNativeModule("BraavoCore").verifyVectors(contractJson)`.

Record results in `rust/MEASURE.md`.
