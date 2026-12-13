import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { applyCodeSigning, validateSigning, CERT_PATH, PLUGIN_ENTRY } = require("../scripts/check-updates-signing.cjs");
const withUpdatesCodeSigning = require("../plugins/withUpdatesCodeSigning.cjs");

// Format-only fixtures: malformed placeholder PEM bodies, never a real key or certificate.
const FAKE_CERT = "-----BEGIN CERTIFICATE-----\nZmFrZS1jZXJ0\n-----END CERTIFICATE-----\n";
const FAKE_KEY = "-----BEGIN PRIVATE KEY-----\nZmFrZS1rZXk=\n-----END PRIVATE KEY-----\n";
const BASE = { url: "https://u.expo.dev/example" };

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ota-sign-"));
  fs.mkdirSync(path.join(root, "certs"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("OTA code signing config", () => {
  it("leaves updates unchanged when no certificate is present", () => {
    expect(applyCodeSigning(BASE, root)).toEqual(BASE);
  });

  it("adds certificate path and metadata when a certificate is present", () => {
    fs.writeFileSync(path.join(root, CERT_PATH), FAKE_CERT);
    expect(applyCodeSigning(BASE, root)).toEqual({
      ...BASE,
      codeSigningCertificate: `./${CERT_PATH}`,
      codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
    });
  });

  it("rejects a certificate file that contains a private key", () => {
    fs.writeFileSync(path.join(root, CERT_PATH), FAKE_CERT + FAKE_KEY);
    const cfg = applyCodeSigning(BASE, root);
    const res = validateSigning(cfg, root);
    expect(res.ok).toBe(false);
    expect(res.problems.join(" ")).toMatch(/private key/i);
  });

  it("accepts a valid certificate configuration", () => {
    fs.writeFileSync(path.join(root, CERT_PATH), FAKE_CERT);
    const res = validateSigning(applyCodeSigning(BASE, root), root, { require: true });
    expect(res).toMatchObject({ ok: true, problems: [] });
  });

  it("rejects an unsigned configuration in require mode but only warns otherwise", () => {
    const strict = validateSigning(BASE, root, { require: true });
    expect(strict.ok).toBe(false);
    const lenient = validateSigning(BASE, root);
    expect(lenient.ok).toBe(true);
    expect(lenient.warnings.length).toBeGreaterThan(0);
  });

  it("rejects wrong metadata alg", () => {
    fs.writeFileSync(path.join(root, CERT_PATH), FAKE_CERT);
    const cfg = applyCodeSigning(BASE, root);
    cfg.codeSigningMetadata.alg = "rsa-v1_5-sha1";
    const res = validateSigning(cfg, root);
    expect(res.ok).toBe(false);
    expect(res.problems.join(" ")).toMatch(/alg/);
  });

  it("rejects files that are not a CERTIFICATE PEM block", () => {
    const cases = [
      "-----BEGIN PUBLIC KEY-----\nZmFrZQ==\n-----END PUBLIC KEY-----\n",
      "",
      "garbage content",
    ];
    for (const body of cases) {
      fs.writeFileSync(path.join(root, CERT_PATH), body);
      const res = validateSigning(applyCodeSigning(BASE, root), root);
      expect(res.ok, JSON.stringify(body)).toBe(false);
      expect(res.problems.join(" ")).toMatch(/CERTIFICATE/);
    }
  });

  it("does not create an updates object when none exists and no certificate is present", () => {
    expect(applyCodeSigning(undefined, root)).toBeUndefined();
  });

  it("fails require mode when the plugin is not registered, warns otherwise", () => {
    fs.writeFileSync(path.join(root, CERT_PATH), FAKE_CERT);
    const cfg = applyCodeSigning(BASE, root);
    const strict = validateSigning(cfg, root, { require: true, pluginRegistered: false });
    expect(strict.ok).toBe(false);
    expect(strict.problems.join(" ")).toMatch(/plugin/i);
    const lenient = validateSigning(cfg, root, { pluginRegistered: false });
    expect(lenient.ok).toBe(true);
    expect(lenient.warnings.join(" ")).toMatch(/plugin/i);
    expect(validateSigning(cfg, root, { require: true, pluginRegistered: true }).ok).toBe(true);
  });

  it("registers the plugin entry in app.json", () => {
    const appJson = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../app.json"), "utf8"));
    expect(appJson.expo.plugins).toContain(PLUGIN_ENTRY);
  });
});

describe("withUpdatesCodeSigning plugin", () => {
  it("adds both signing fields when the certificate exists", () => {
    fs.writeFileSync(path.join(root, CERT_PATH), FAKE_CERT);
    const out = withUpdatesCodeSigning({ name: "x", updates: BASE }, { root });
    expect(out.updates).toEqual({
      ...BASE,
      codeSigningCertificate: `./${CERT_PATH}`,
      codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
    });
    expect(out.name).toBe("x");
  });

  it("returns the config unchanged when no certificate exists", () => {
    const input = { name: "x", updates: BASE };
    expect(withUpdatesCodeSigning(input, { root })).toEqual(input);
    expect(withUpdatesCodeSigning({ name: "x" }, { root })).toEqual({ name: "x" });
  });
});
