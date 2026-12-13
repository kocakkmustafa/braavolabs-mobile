#!/usr/bin/env node
// OTA code-signing config helper and gate (BRA-134).
// Only a PUBLIC certificate may live in the repo. The private key never does.
const fs = require("node:fs");
const path = require("node:path");

const CERT_PATH = "certs/updates-code-signing.pem";
const PLUGIN_ENTRY = "./plugins/withUpdatesCodeSigning.cjs";
const METADATA =Object.freeze({ keyid: "main", alg: "rsa-v1_5-sha256" });

/** Returns a copy of `updates` with signing fields added when the public cert exists. */
function applyCodeSigning(updates, root) {
  if (!fs.existsSync(path.join(root, CERT_PATH))) return updates;
  return {
    ...(updates || {}),
    codeSigningCertificate: `./${CERT_PATH}`,
    codeSigningMetadata: { ...METADATA },
  };
}

/** Validates the (already applied) updates config. Pure apart from reading the cert file. */
function validateSigning(updates, root, opts = {}) {
  const problems = [];
  const warnings = [];
  const cfg = updates || {};
  const certRel = cfg.codeSigningCertificate;
  const meta = cfg.codeSigningMetadata;

  if (opts.pluginRegistered === false) {
    const msg = `${PLUGIN_ENTRY} is not registered in app.json plugins; signing config is not applied`;
    (opts.require ? problems : warnings).push(msg);
  }

  if (!certRel && !meta) {
    const msg = "OTA code signing is not configured (updates are accepted unsigned)";
    (opts.require ? problems : warnings).push(msg);
    return { ok: problems.length === 0, problems, warnings };
  }
  if (!certRel) problems.push("codeSigningMetadata is set but codeSigningCertificate is missing");
  if (!meta) problems.push("codeSigningCertificate is set but codeSigningMetadata is missing");

  if (certRel) {
    const file = path.resolve(root, certRel);
    if (!fs.existsSync(file)) {
      problems.push(`certificate file not found: ${certRel}`);
    } else {
      const pem = fs.readFileSync(file, "utf8");
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(pem)) {
        problems.push("certificate file contains a private key; remove it and rotate the key");
      }
      if (!/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.test(pem)) {
        problems.push("certificate file is not a PEM CERTIFICATE block");
      }
    }
  }
  if (meta) {
    if (!meta.keyid) problems.push("codeSigningMetadata.keyid is missing");
    if (meta.alg !== METADATA.alg) {
      problems.push(`codeSigningMetadata.alg must be ${METADATA.alg}`);
    }
  }
  return { ok: problems.length === 0, problems, warnings };
}

function main(argv) {
  const root = path.resolve(__dirname, "..");
  const appJson = JSON.parse(fs.readFileSync(path.join(root, "app.json"), "utf8"));
  const updates = applyCodeSigning(appJson.expo && appJson.expo.updates, root);
  const plugins = (appJson.expo && appJson.expo.plugins) || [];
  const pluginRegistered = plugins.some((p) => (Array.isArray(p) ? p[0] : p) === PLUGIN_ENTRY);
  const res = validateSigning(updates, root, { require: argv.includes("--require"), pluginRegistered });
  for (const w of res.warnings) console.warn(`WARN: ${w}`);
  for (const p of res.problems) console.error(`FAIL: ${p}`);
  if (res.ok && res.warnings.length === 0) console.log("OTA code signing config OK");
  return res.ok ? 0 : 1;
}

module.exports = { applyCodeSigning, validateSigning, CERT_PATH, METADATA, PLUGIN_ENTRY };

if (require.main === module) process.exit(main(process.argv.slice(2)));
