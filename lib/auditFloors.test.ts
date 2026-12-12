import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// BRA-295: `pnpm audit` reported 31 open advisories (25 high). Fixable ones are
// closed with `pnpm.overrides`; this test pins the lockfile to the patched floor
// per major line, so a later install cannot silently resolve a vulnerable copy.
// Floors come from the advisory databases on 2026-12-05 (`pnpm audit --json`).
// A major line that is missing from `floors` is not allowed to resolve at all,
// unless it is listed in `unflagged` (no advisory covers it).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lock = readFileSync(resolve(ROOT, "pnpm-lock.yaml"), "utf8");

const AUDITED: Record<string, { floors: Record<string, string>; unflagged?: string[] }> = {
  // tar 8 (the fix for the other 20 tar advisories) changes `extract()` to return
  // a Promise instead of a stream; `@expo/cli` 54 pipes into it (utils/npm.js), and
  // its newest SDK-54 release still asks for ^7.5.2. Moving to tar 8 needs an
  // Expo SDK upgrade (BRA-103); the remaining tar advisories are listed in SECURITY.md.
  tar: { floors: { "7": "7.5.24" } },
  ws: { floors: { "6": "6.2.7", "7": "7.5.14", "8": "8.23.0" } },
  "cross-spawn": { floors: { "7": "7.1.1" } },
  "node-forge": { floors: { "1": "1.4.4" } },
  terser: { floors: { "5": "5.51.3" } },
  minimatch: { floors: { "11": "11.0.8" }, unflagged: ["3"] },
};

const parse = (version: string) => version.split(".").map(Number);
function atLeast(version: string, floor: string) {
  const v = parse(version);
  const f = parse(floor);
  for (let i = 0; i < 3; i++) if (v[i] !== f[i]) return v[i] > f[i];
  return true;
}

function resolved(name: string): string[] {
  const escaped = name.replace(/[-/]/g, "\\$&");
  return [
    ...new Set(
      [...lock.matchAll(new RegExp(`^ {2}${escaped}@(\\d+\\.\\d+\\.\\d+):$`, "gm"))].map(
        (m) => m[1],
      ),
    ),
  ];
}

describe("lockfile resolves patched versions of the audited packages", () => {
  for (const [name, { floors, unflagged = [] }] of Object.entries(AUDITED)) {
    it(`${name} is at or above its patched floor in every major line`, () => {
      const versions = resolved(name);
      expect(versions.length, `${name} not found in the lockfile`).toBeGreaterThan(0);
      const offenders = versions.filter((version) => {
        const major = version.split(".")[0];
        if (unflagged.includes(major)) return false;
        const floor = floors[major];
        return floor === undefined || !atLeast(version, floor);
      });
      expect(offenders).toEqual([]);
    });
  }
});

// BRA-553: time-limited `pnpm audit` exception, tar only (see SECURITY.md).
const IGNORE_DEADLINE = "2027-03-12";
const IGNORED = new Set<string>(
  JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")).pnpm?.auditConfig?.ignoreGhsas ??
    [],
);
// Human review gate: only these ids may be ignored (22 tar + 1 glob 7.2.3, see SECURITY.md);
// any other id fails. Adding one here needs an explicit human decision.
const TAR_ALLOWED = new Set<string>([
  "GHSA-c6wh-w8c3-cv3g",
  "GHSA-25mm-r35j-6hgm",
  "GHSA-343g-5v7x-x325",
  "GHSA-3wwj-8j6r-q339",
  "GHSA-4pf9-5fpx-xmr6",
  "GHSA-5qxq-cgm8-6j7r",
  "GHSA-6wwr-g865-f46r",
  "GHSA-72fp-85cc-g945",
  "GHSA-7c32-79xj-j3jp",
  "GHSA-9239-v992-p74f",
  "GHSA-98v3-7xjr-fg83",
  "GHSA-9hmx-4f52-v64x",
  "GHSA-ffhw-4r4q-5cwv",
  "GHSA-gvrf-jx37-rjv5",
  "GHSA-hqgx-p3r3-2cfg",
  "GHSA-jmj2-9c5q-vw73",
  "GHSA-mhqm-9wj8-w7r4",
  "GHSA-mpg7-vg3p-wc3m",
  "GHSA-p96f-8xj2-g85p",
  "GHSA-qv2w-fc3h-pm27",
  "GHSA-rgjp-p5j7-w36x",
  "GHSA-wpwg-r92p-fjjh",
  "GHSA-xm6h-2993-3ch9",
]);

describe("pnpm audit exception (BRA-553)", () => {
  it("lists only the allowed advisories", () => {
    const extra = [...IGNORED].filter((id) => !TAR_ALLOWED.has(id));
    expect(extra).toEqual([]);
  });

  it("has not passed its deadline", () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(today <= IGNORE_DEADLINE, `exception expired on ${IGNORE_DEADLINE}`).toBe(true);
  });
});
