import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// BRA-295: `pnpm audit` reported 31 open advisories (25 high). Fixable ones are
// closed with `pnpm.overrides`; this test pins the lockfile to the patched floor
// per major line, so a later install cannot silently resolve a vulnerable copy.
// Floors come from the advisory databases on 2026-12-05 (`pnpm audit --json`);
// ws, node-forge, minimatch, ua-parser-js, js-yaml and glob were raised on 2026-12-31.
// A major line that is missing from `floors` is not allowed to resolve at all,
// unless it is listed in `unflagged` (no advisory covers it).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lock = readFileSync(resolve(ROOT, "pnpm-lock.yaml"), "utf8");

const AUDITED: Record<string, { floors: Record<string, string>; unflagged?: string[] }> = {
  // tar and glob 7 left the tree with the Expo SDK 58 upgrade (BRA-103).
  zod: { floors: { "4": "4.6.6" } },
  ws: { floors: { "6": "6.2.7", "7": "7.5.16", "8": "8.23.4" } },
  "cross-spawn": { floors: { "7": "7.1.1" } },
  "node-forge": { floors: { "1": "1.7.0" } },
  terser: { floors: { "5": "5.51.3" } },
  minimatch: { floors: { "11": "11.0.31" }, unflagged: ["3"] },
  "ua-parser-js": { floors: { "0": "0.7.42", "1": "1.0.42" } },
  "js-yaml": { floors: { "4": "4.3.3" } },
  glob: { floors: { "15": "15.0.20" } },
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

// BRA-103: the Expo SDK 58 upgrade removed the last tar/glob 7 advisories, so no
// audit exception remains. Any new one needs an explicit human decision.
describe("pnpm audit exceptions", () => {
  it("lists no ignored advisories", () => {
    const pkg = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8"));
    expect(pkg.pnpm?.auditConfig?.ignoreGhsas ?? []).toEqual([]);
  });

  it("keeps osv-scanner.toml free of ignore entries", () => {
    expect(readFileSync(resolve(ROOT, "osv-scanner.toml"), "utf8")).not.toContain("[[IgnoredVulns]]");
  });
});
