# Bridge measurement (YENI-22)

Compare UBRN (`modules/braavo-core-ubrn`) with Expo Modules + UniFFI (`modules/braavo-core-expo`).

## Thresholds

- extra work per slice <= 1 day
- iOS and Android vector tests green (`verifyVectors` reports 75/75)
- Android 16 KB page alignment OK
- <= 6 MB per ABI
- cold start delta <= 100 ms

## Shared library measurements on 2026-12-15

The measurement branch combines the UniFFI 0.29.5 prototype with the mobile core
using ed25519-dalek 3.0.0 and curve25519-dalek 5.1.0.
The TypeScript application does not import the prototype. Both candidates would use
this Rust code. These results do not select a candidate.

On an arm64 macOS host, all 29 core tests and all three wrapper tests passed.
The wrapper replayed 65 relay events and 10 commands, with 75 of 75 expected
outcomes. This calls the wrapper directly in Rust. The device tests below still
need to cross the generated bindings.

| Rust target | Clean build (s) | Warm build (s) | Library bytes | ELF LOAD alignment |
| --- | ---: | ---: | ---: | --- |
| Android arm64 | 50.31 | 0.72 | 566,872 | 0x4000 on all three segments |
| Android armv7 | 39.11 | 0.30 | 414,904 | 0x4000 on all three segments |
| Android x86_64 | 33.81 | 0.44 | 642,224 | 0x4000 on all three segments |
| iOS arm64 (static archive) | 38.83 | 0.21 | 19,922,144 | n/a |

The default armv7 build produced 4 KiB alignment (`0x1000`) on all three segments.
The helper passes `-Wl,-z,max-page-size=16384` to the armv7 linker for this
measurement. Check the actual packaged libraries separately when a candidate
is integrated. The helper leaves application build settings untouched.

Each time is a single wall-clock observation. The clean run used an empty Cargo
target directory with dependencies cached locally. The warm run repeated the same
command immediately. Sizes exclude generated bindings and app packaging. Android
sizes use the stripped shared object. The iOS static archive includes unlinked code,
so use a linked app to assess its contribution to the 6 MB budget.

### Reproduce the host checks

Use Python 3, Rust 1.100.1 with Clippy and rustfmt, Xcode 27.0 and Android NDK
30.0.16248370 on macOS. Set `ANDROID_NDK_HOME` to the NDK root. Install the targets
`aarch64-linux-android`, `armv7-linux-androideabi`, `x86_64-linux-android` and
`aarch64-apple-ios`. The Android linkers target API level 24. Cache dependencies
with `cargo fetch --manifest-path rust/Cargo.toml --locked` if needed.

From the repository root, run the following commands.

```sh
export RUSTUP_TOOLCHAIN=1.100.1
cargo fmt --manifest-path rust/Cargo.toml --all --check
cargo clippy --manifest-path rust/Cargo.toml --workspace --all-targets --locked --offline -- -D warnings
cargo test --manifest-path rust/Cargo.toml --workspace --locked --offline
python3 rust/measure_host.py
```

The helper runs each release build twice, reads the library size and Android
segment alignments, then removes only its own temporary build directory. It does
not install, sign or launch an app.

## Candidate measurements still needed

| Item | Command / method |
| --- | --- |
| Build time | `time cargo build -p braavo-core-ffi --release --target <triple>` (cold and warm), then the candidate's own build step |
| `.so` size per ABI | `ls -l` / `stat` on each `libbraavo_core_ffi.so` (after strip, release profile) |
| Cold start delta | app cold start with and without the module (same device, 10 runs, median) |
| Android 16 KB alignment | `llvm-readelf -l <so> \| grep LOAD` -> every `Align` must be at least `0x4000` |
| Reanimated patch interaction | build and launch with the existing reanimated patch applied and check for native link, duplicate-symbol or startup issues |
| Vector tests | call `verifyVectors(contractJson)` on both platforms, expect 75/75 |

## Candidate results (unmeasured)

| Item | UBRN iOS | UBRN Android | Expo iOS | Expo Android |
| --- | --- | --- | --- | --- |
| Build time (cold) | | | | |
| Build time (warm) | | | | |
| `.so` / lib size (arm64) | | | | |
| `.so` size armv7 | | | | |
| `.so` size x86_64 | | | | |
| Cold start delta | | | | |
| 16 KB alignment | n/a | | n/a | |
| Reanimated interaction | | | | |
| Vector tests 75/75 | | | | |
| Extra work (days) | | | | |
