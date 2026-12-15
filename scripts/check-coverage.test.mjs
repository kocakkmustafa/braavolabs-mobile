import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import { coverageSummary } from "./check-coverage.mjs";

const sources = ["app/home.tsx", "components/Button.tsx", "lib/api.ts"];
function fixture() {
  function metrics(covered, total) {
    return Object.fromEntries(
      ["lines", "branches", "functions", "statements"].map((key) => [
        key,
        { covered, total, pct: (covered / total) * 100 },
      ]),
    );
  }
  return {
    total: metrics(1, 4),
    [resolve(sources[0])]: metrics(0, 1),
    [resolve(sources[1])]: metrics(0, 1),
    [resolve(sources[2])]: metrics(1, 2),
  };
}

test("reports all four metrics including untouched screens and components", () => {
  const summary = coverageSummary(fixture(), sources);
  for (const key of ["lines", "branches", "functions", "statements"]) {
    assert.ok(summary.includes(`| ${key} | 1 / 4 | 25% |`));
  }
});

test("rejects incomplete file lists even if the omitted file had no hits", () => {
  const report = fixture();
  delete report[resolve(sources[0])];
  assert.throws(() => coverageSummary(report, sources), /source files/);
});

test("rejects extra test files and empty reports", () => {
  const report = fixture();
  report[resolve("lib/api.test.ts")] = report[resolve(sources[2])];
  assert.throws(() => coverageSummary(report, sources), /source files/);
  assert.throws(() => coverageSummary({ total: {} }, []), /source files/);
});

test("rejects inconsistent totals, missing metrics and invalid counts", () => {
  const report = fixture();
  report.total.lines.total++;
  assert.throws(() => coverageSummary(report, sources), /lines/);
  const missing = fixture();
  delete missing.total.functions;
  assert.throws(() => coverageSummary(missing, sources), /functions/);
  const invalid = fixture();
  invalid[resolve(sources[0])].branches.covered = 2;
  assert.throws(() => coverageSummary(invalid, sources), /branches/);
});

test("rejects an invalid percentage instead of putting it in the summary", () => {
  const report = fixture();
  report.total.statements.pct = "100";
  assert.throws(() => coverageSummary(report, sources), /percentage/);
});
