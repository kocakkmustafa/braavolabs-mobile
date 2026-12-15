import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EXCEPTIONS, checkLicenses, evaluateExpression } from "./check-licenses.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "check-licenses.mjs");

// pnpm licenses list --json shape: { "<license>": [ { name, versions, license, ... } ] }
const pnpmJson = (entries) => {
  const out = {};
  for (const [name, version, license] of entries) {
    (out[license] ??= []).push({ name, versions: [version], license });
  }
  return out;
};

const run = (data, extraArgs = [], raw) => {
  const dir = mkdtempSync(join(tmpdir(), "bra023-"));
  const input = join(dir, "in.json");
  writeFileSync(input, raw ?? JSON.stringify(data));
  const r = spawnSync(process.execPath, [SCRIPT, "--input", input, ...extraArgs], { encoding: "utf8" });
  return { dir, ...r };
};

test("allowed licenses pass", () => {
  const r = checkLicenses(pnpmJson([["a", "1.0.0", "MIT"], ["b", "2.0.0", "Apache-2.0"], ["c", "1.1.0", "ISC"]]));
  assert.equal(r.ok, true);
  assert.equal(r.violations.length, 0);
});

test("GPL is red", () => {
  const r = checkLicenses(pnpmJson([["a", "1.0.0", "MIT"], ["g", "3.0.0", "GPL-3.0-only"]]));
  assert.equal(r.ok, false);
  assert.equal(r.violations[0].name, "g");
});

test("LGPL, AGPL, SSPL and BUSL are red", () => {
  for (const l of ["LGPL-2.1", "AGPL-3.0-or-later", "SSPL-1.0", "BUSL-1.1"]) {
    assert.equal(checkLicenses(pnpmJson([["x", "1.0.0", l]])).ok, false, l);
  }
});

test("empty and unknown licenses are red", () => {
  assert.equal(checkLicenses(pnpmJson([["x", "1.0.0", ""]])).ok, false);
  assert.equal(checkLicenses(pnpmJson([["x", "1.0.0", "Unknown"]])).ok, false);
  assert.equal(checkLicenses(pnpmJson([["x", "1.0.0", "SEE LICENSE IN LICENSE.txt"]])).ok, false);
});

test("(MIT OR GPL-3.0) passes", () => {
  assert.equal(checkLicenses(pnpmJson([["x", "1.0.0", "(MIT OR GPL-3.0)"]])).ok, true);
});

test("MIT AND GPL-3.0 is red", () => {
  assert.equal(checkLicenses(pnpmJson([["x", "1.0.0", "MIT AND GPL-3.0"]])).ok, false);
});

test("nested parentheses and AND/OR precedence", () => {
  assert.equal(evaluateExpression("(MIT AND ISC) OR GPL-3.0"), true);
  assert.equal(evaluateExpression("MIT AND (ISC OR GPL-3.0)"), true);
  assert.equal(evaluateExpression("MIT AND (GPL-3.0 OR AGPL-3.0)"), false);
  assert.equal(evaluateExpression("(MIT"), false);
});

test("trailing tokens without an operator are red", () => {
  assert.equal(evaluateExpression("MIT GPL-3.0"), false);
  assert.equal(evaluateExpression("MIT ISC"), false);
  assert.equal(checkLicenses(pnpmJson([["x", "1.0.0", "MIT ISC"]])).ok, false);
});

test("WITH exception must match exactly", () => {
  assert.equal(evaluateExpression("GPL-2.0 WITH Classpath-exception-2.0"), false);
  assert.equal(evaluateExpression("MIT WITH Some-exception"), false);
});

test("array and object license shapes are normalized", () => {
  const data = { MIT: [{ name: "a", versions: ["1.0.0"], license: ["MIT", "ISC"] }] };
  assert.equal(checkLicenses(data).ok, true);
  const obj = { MIT: [{ name: "b", versions: ["1.0.0"], license: { type: "MIT" } }] };
  assert.equal(checkLicenses(obj).ok, true);
  const bad = { x: [{ name: "c", versions: ["1.0.0"], license: { type: "GPL-3.0" } }] };
  assert.equal(checkLicenses(bad).ok, false);
});

test("an exception passes at the exact version only", () => {
  const exceptions = { "weird@1.2.3": { license: "GPL-3.0", reason: "reviewed: build-time tool, not bundled" } };
  const data = (v) => pnpmJson([["weird", v, "GPL-3.0"]]);
  assert.equal(checkLicenses(data("1.2.3"), { exceptions }).ok, true);
  const other = checkLicenses(data("1.2.4"), { exceptions });
  assert.equal(other.ok, false);
  assert.equal(other.violations.length, 1);
});

test("an exception without a reason does not apply", () => {
  const exceptions = { "weird@1.2.3": { license: "GPL-3.0", reason: "" } };
  assert.equal(checkLicenses(pnpmJson([["weird", "1.2.3", "GPL-3.0"]]), { exceptions }).ok, false);
});

test("an exception is red when the reported license differs from the excepted one", () => {
  const exceptions = { "weird@1.2.3": { license: "FSL-1.1-MIT", reason: "reviewed" } };
  assert.equal(checkLicenses(pnpmJson([["weird", "1.2.3", "FSL-1.1-MIT"]]), { exceptions }).ok, true);
  assert.equal(checkLicenses(pnpmJson([["weird", "1.2.3", "GPL-3.0"]]), { exceptions }).ok, false);
  assert.equal(checkLicenses(pnpmJson([["weird", "1.2.3", "Proprietary"]]), { exceptions }).ok, false);
});

test("built-in exceptions cover only the reviewed Sentry CLI entries", () => {
  assert.deepEqual(Object.keys(EXCEPTIONS).sort(), [
    "@sentry/cli-darwin@2.58.6", "@sentry/cli-darwin@3.8.0",
    "@sentry/cli-linux-x64@2.58.6", "@sentry/cli-linux-x64@3.8.0",
    "@sentry/cli@2.58.6", "@sentry/cli@3.8.0",
  ]);
  for (const e of Object.values(EXCEPTIONS)) assert.equal(e.license, "FSL-1.1-MIT");
  assert.equal(checkLicenses(pnpmJson([["@sentry/cli-linux-arm64", "3.8.0", "FSL-1.1-MIT"]])).ok, false);
});

test("a package with several versions is checked per version", () => {
  const data = { MIT: [{ name: "a", versions: ["1.0.0", "2.0.0"], license: "MIT" }] };
  assert.equal(checkLicenses(data).packages.length, 2);
});

test("empty input is red", () => {
  assert.equal(checkLicenses({}).ok, false);
  assert.equal(checkLicenses(null).ok, false);
});

test("CLI: broken JSON exits non-zero", () => {
  const r = run(null, [], "{not json");
  assert.notEqual(r.status, 0);
});

test("CLI: empty object exits non-zero", () => {
  assert.notEqual(run({}).status, 0);
});

test("CLI: GPL exits non-zero and names the package", () => {
  const r = run(pnpmJson([["evil", "1.0.0", "GPL-3.0"]]));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr + r.stdout, /evil@1\.0\.0/);
});

test("CLI: allowed input exits 0, prints a summary and writes the report", () => {
  const dir = mkdtempSync(join(tmpdir(), "bra023-rep-"));
  const report = join(dir, "license-report.md");
  const r = run(pnpmJson([["a", "1.0.0", "MIT"], ["b", "2.0.0", "MIT"], ["c", "1.0.0", "ISC"]]), ["--report", report]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /MIT: 2/);
  assert.equal(existsSync(report), true);
  const md = readFileSync(report, "utf8");
  assert.match(md, /\| a \| 1\.0\.0 \| MIT \|/);
  assert.match(md, /\| c \| 1\.0\.0 \| ISC \|/);
});

test("NOTICE exists and names the license report and SBOM artifacts", () => {
  const notice = readFileSync(join(HERE, "..", "NOTICE"), "utf8");
  assert.match(notice, /YULA Lab/);
  assert.match(notice, /license-report/);
  assert.match(notice, /sbom-spdx/);
  assert.match(notice, /Geist/);
  assert.match(notice, /Google Sans/);
});
