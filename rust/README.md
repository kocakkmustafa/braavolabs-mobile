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
