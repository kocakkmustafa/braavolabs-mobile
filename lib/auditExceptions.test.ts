import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// BRA-099: GHSA-g3hv-75wg-m249 (minimatch glob-pattern DoS) must be closed by a
// resolved version, not by an audit exception. The advisory covers minimatch
// >=7.0.0 <11.0.1; `pnpm.overrides` already pins the 9/10-range requests to 11.x.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");
const ADVISORY = "GHSA-g3hv-75wg-m249";

const parse = (version: string) => version.split(".").map(Number) as [number, number, number];
function atLeast([a, b, c]: [number, number, number], [x, y, z]: [number, number, number]) {
  return a !== x ? a > x : b !== y ? b > y : c >= z;
}

describe("dependency audit exceptions", () => {
  it(`${ADVISORY} is not silenced in the package manager config`, () => {
    const pkg = JSON.parse(read("package.json")) as { pnpm?: { auditConfig?: { ignoreGhsas?: string[]; ignoreCves?: string[] } } };
    expect(pkg.pnpm?.auditConfig?.ignoreGhsas ?? []).not.toContain(ADVISORY);
    expect(read(".npmrc")).not.toContain(ADVISORY);
    expect(read(".github/workflows/ci.yml")).not.toContain(ADVISORY);
  });

  it(`${ADVISORY} has no accepted-risk row in SECURITY.md`, () => {
    // A table row would start with the advisory id; the prose note may name it.
    expect(read("SECURITY.md")).not.toMatch(new RegExp(`^\\|\\s*${ADVISORY}`, "m"));
  });

  it("the lockfile resolves no minimatch inside the advisory range (>=7.0.0 <11.0.1)", () => {
    const resolved = [...read("pnpm-lock.yaml").matchAll(/^ {2}minimatch@(\d+\.\d+\.\d+):/gm)].map((m) => m[1]);
    expect(resolved.length).toBeGreaterThan(0);
    const inRange = resolved.filter((v) => atLeast(parse(v), [7, 0, 0]) && !atLeast(parse(v), [11, 0, 1]));
    expect(inRange).toEqual([]);
  });

  it("the override that moves the 9/10-range requests to 11.x stays in place", () => {
    const pkg = JSON.parse(read("package.json")) as { pnpm: { overrides: Record<string, string> } };
    expect(pkg.pnpm.overrides["minimatch@>=9.0.0 <11.0.1"]).toMatch(/^11\./);
  });
});
