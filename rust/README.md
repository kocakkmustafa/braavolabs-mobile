# Rust slice

A Cargo workspace for the shared, I/O-free core that the mobile app may later consume through
a native bridge. Nothing in the TypeScript app imports it yet.

## `braavo-core`

- `frame`: incremental SSE frame parser (256 KB frame limit, `id` must equal `seq`, `sessionId` must match)
  and validators for relay session events and control commands.
- `verify`: Ed25519 signature check (`ed25519-dalek` 3.x on `curve25519-dalek` 5.1+, `verify_strict`). The relay contract carries no
  signatures today; this is groundwork for signed approvals.
- No network, async runtime or file access in the library (tests read the vector files).

## Vectors

- `vectors/relay-contract.json` and `relay-contract.json.sha256` are byte-exact copies of the platform's
  golden vectors. **Update order: platform first, then copy both files here** (a test compares the copy
  with the sidecar hash). Never edit the copy by hand.
- `vectors/ed25519-rfc8032.json` holds the RFC 8032 section 7.1 test vectors.

## Run

```sh
cargo fmt --manifest-path rust/Cargo.toml --check
cargo clippy --manifest-path rust/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path rust/Cargo.toml --locked
```

## Android alignment (BRA-160)

Run Cargo from the repository root or under it so Cargo discovers the
[Android linker flags](../.cargo/config.toml). With Python 3 and the Android
NDK on macOS or Linux, set `ANDROID_NDK_HOME` to the NDK root and run:

```sh
python3 -B -m unittest discover -s rust -p test_android_alignment.py
rustup target add armv7-linux-androideabi aarch64-linux-android x86_64-linux-android
python3 rust/check_android_alignment.py
```

CI temporarily links the core as a test shared library for each target and
checks every ELF LOAD segment for at least 16 KiB alignment. The normal crate
type is unchanged. The [bridge prototypes](MEASURE.md) remain separate.
When a bridge is integrated, repeat the [Android 16 KB checks](https://developer.android.com/guide/practices/page-sizes)
on the packaged libraries, APK and target device.
