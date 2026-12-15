#!/usr/bin/env node
// BRA-023: license gate for the production dependency tree.
// Input: `pnpm licenses list --json --prod` (or `--input <file>` with the same JSON shape).
// Fails closed: command failure, unparsable output, or an empty package list exits non-zero.
// Usage: node scripts/check-licenses.mjs [--input <json>] [--report <markdown-path>]
// Zero dependencies (node built-ins only).
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Aligned with the desktop cargo-deny allow list. Add an entry only when it really shows up in
// the production tree, is permissive, and carries a reason here.
export const ALLOWED = [
  "0BSD",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "Unicode-3.0",
  "Unlicense",
  "Zlib",
  // Extras below were found in the production tree and are permissive:
  "BlueOak-1.0.0", // glob, minimatch, lru-cache, minipass, path-scurry, sax (permissive, MIT-like)
  "CC-BY-4.0", // caniuse-lite browser data (attribution only)
  "OFL-1.1", // bundled Geist fonts (@expo-google-fonts/*); license text ships in assets/fonts
  "Python-2.0", // argparse (permissive)
];

// Exceptions are `name@version` -> { license, reason }. A new version of the package drops the
// exception, and so does a reported license that differs from the excepted one (the gate goes
// red again and the entry must be re-reviewed).
const SENTRY_CLI_REASON =
  "Build-time upload CLI pulled in by @sentry/react-native, not bundled into the app; " +
  "FSL converts to MIT after two years; re-review on version bump.";
const sentryCli = (name, version) => [
  `${name}@${version}`,
  { license: "FSL-1.1-MIT", reason: SENTRY_CLI_REASON },
];
export const EXCEPTIONS = Object.fromEntries(
  ["2.58.6", "3.8.0"].flatMap((v) =>
    ["@sentry/cli", "@sentry/cli-linux-x64", "@sentry/cli-darwin"].map((n) => sentryCli(n, v)),
  ),
);

const normId = (s) => s.trim().toLowerCase();

// SPDX expression evaluator: WITH (tightest) > AND > OR, parentheses supported.
// `X WITH Y` passes only when the exact string "X WITH Y" is in the allow list.
export function evaluateExpression(expr, allowed = ALLOWED) {
  if (typeof expr !== "string" || expr.trim() === "") return false;
  const allow = new Set(allowed.map(normId));
  const tokens = expr.match(/\(|\)|[^\s()]+/g) ?? [];
  let pos = 0;
  const peek = () => tokens[pos];
  const isKw = (t, k) => typeof t === "string" && t.toUpperCase() === k;

  function parseOr() {
    let v = parseAnd();
    while (isKw(peek(), "OR")) {
      pos += 1;
      const r = parseAnd();
      v = v || r;
    }
    return v;
  }
  function parseAnd() {
    let v = parseAtom();
    while (isKw(peek(), "AND")) {
      pos += 1;
      const r = parseAtom();
      v = v && r;
    }
    return v;
  }
  function parseAtom() {
    const t = peek();
    if (t === undefined) throw new Error("unexpected end");
    if (t === "(") {
      pos += 1;
      const v = parseOr();
      if (peek() !== ")") throw new Error("missing )");
      pos += 1;
      return v;
    }
    if (t === ")" || isKw(t, "AND") || isKw(t, "OR") || isKw(t, "WITH")) throw new Error(`unexpected ${t}`);
    pos += 1;
    if (isKw(peek(), "WITH")) {
      pos += 1;
      const exc = peek();
      if (exc === undefined || exc === "(" || exc === ")") throw new Error("missing exception");
      pos += 1;
      return allow.has(normId(`${t} WITH ${exc}`));
    }
    return allow.has(normId(t));
  }

  try {
    const v = parseOr();
    return pos === tokens.length ? v : false;
  } catch {
    return false;
  }
}

function normalizeLicense(value) {
  if (Array.isArray(value)) {
    const parts = value.map(normalizeLicense).filter(Boolean);
    return parts.length ? `(${parts.join(" OR ")})` : "";
  }
  if (value && typeof value === "object") return normalizeLicense(value.type ?? value.name ?? "");
  return typeof value === "string" ? value.trim() : "";
}

// Flatten pnpm's `{ "<license>": [ { name, versions, license } ] }` into one row per name@version.
export function flatten(data) {
  const rows = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) return rows;
  for (const [key, list] of Object.entries(data)) {
    if (!Array.isArray(list)) continue;
    for (const pkg of list) {
      if (!pkg || typeof pkg.name !== "string") continue;
      const license = normalizeLicense(pkg.license) || normalizeLicense(key);
      const versions = Array.isArray(pkg.versions) && pkg.versions.length ? pkg.versions : [pkg.version ?? ""];
      for (const version of versions) rows.push({ name: pkg.name, version: String(version), license });
    }
  }
  return rows;
}

export function checkLicenses(data, { exceptions = EXCEPTIONS, allowed = ALLOWED } = {}) {
  const packages = flatten(data);
  if (packages.length === 0) {
    return { ok: false, packages, violations: [], counts: {}, error: "no packages found (failing closed)" };
  }
  const violations = [];
  const counts = {};
  for (const p of packages) {
    const label = p.license || "(empty)";
    counts[label] = (counts[label] ?? 0) + 1;
    const ex = exceptions[`${p.name}@${p.version}`];
    if (ex && typeof ex.reason === "string" && ex.reason.trim() !== "" && ex.license === p.license) continue;
    if (!evaluateExpression(p.license, allowed)) violations.push(p);
  }
  return { ok: violations.length === 0, packages, violations, counts };
}

export function renderReport(result) {
  const rows = [...result.packages].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const lines = ["# License report (production dependencies)", "", `Packages: ${rows.length}`, ""];
  lines.push("| Package | Version | License |", "| --- | --- | --- |");
  for (const p of rows) lines.push(`| ${p.name} | ${p.version} | ${(p.license || "(empty)").replaceAll("|", "\\|")} |`);
  lines.push("");
  return lines.join("\n");
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--input") args.input = argv[++i];
    else if (argv[i] === "--report") args.report = argv[++i];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return args;
}

function loadInput(args) {
  if (args.input) return readFileSync(args.input, "utf8");
  const r = spawnSync("pnpm", ["licenses", "list", "--json", "--prod"], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.error || r.status !== 0) {
    throw new Error(`pnpm licenses list failed: ${r.error?.message ?? (r.stderr || "").trim().slice(0, 500)}`);
  }
  return r.stdout;
}

function main() {
  let result;
  try {
    const args = parseArgs(process.argv.slice(2));
    let data;
    try {
      data = JSON.parse(loadInput(args));
    } catch (e) {
      if (e instanceof SyntaxError) throw new Error(`could not parse license JSON: ${e.message}`);
      throw e;
    }
    result = checkLicenses(data);
    if (args.report && result.packages.length > 0) writeFileSync(args.report, renderReport(result));
  } catch (e) {
    console.error(`check-licenses: ${e.message}`);
    process.exit(2);
  }
  if (result.error) {
    console.error(`check-licenses: ${result.error}`);
    process.exit(2);
  }
  for (const [lic, n] of Object.entries(result.counts).sort((a, b) => b[1] - a[1])) console.log(`${lic}: ${n}`);
  if (!result.ok) {
    for (const v of result.violations) console.error(`DISALLOWED ${v.name}@${v.version}: ${v.license || "(empty)"}`);
    console.error(`check-licenses: ${result.violations.length} disallowed package(s)`);
    process.exit(1);
  }
  console.log(`check-licenses: OK (${result.packages.length} packages)`);
}

const invoked = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invoked) main();
