# OTA update code signing

Status: **pending maintainer key**. The config and gate are in place; no key or certificate exists in the repo yet.

## How it works

- `plugins/withUpdatesCodeSigning.cjs` adds `updates.codeSigningCertificate` and `updates.codeSigningMetadata` (`keyid: main`, `alg: rsa-v1_5-sha256`) to the Expo config **only if** `certs/updates-code-signing.pem` exists. Without it the config is unchanged.
- `node scripts/check-updates-signing.cjs` validates the setup: the file is a PEM `CERTIFICATE`, contains no private key, and the metadata is correct. CI runs it in warning mode. Add `--require` to make an unsigned configuration fail (release gate).

## Maintainer steps (pending maintainer key)

1. Generate the key pair **outside this repository**, following the Expo code signing guide. Keep the private key in a secure secret store only.
2. Commit only the public certificate as `certs/updates-code-signing.pem`. Never commit the private key (`.gitignore` blocks common patterns, and the gate rejects a certificate file containing one).
3. Publish updates with the private key supplied at publish time: `eas update --private-key-path <path-to-private-key>`. Run `eas update` from the project root, because the certificate path in the config is relative.
4. Ship a new native build that embeds the certificate; signing is enforced only on builds that contain it.
5. Before a release, run `node scripts/check-updates-signing.cjs --require`.

## Device acceptance scenario

On a build containing the certificate: an update published **without** a signature (or with a wrong key) must be rejected and the app must keep running the embedded or last valid bundle; an update signed with the correct private key must be applied.
