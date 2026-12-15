import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export function coverageSummary({ total, ...files }, sources) {
  // Keep this inventory independent of Vitest so a narrowed include cannot pass silently.
  assert.ok(sources.length, "No source files found");
  assert.deepEqual(
    Object.keys(files).sort(),
    sources.map((file) => resolve(file)).sort(),
    "Coverage must match app, components and lib source files",
  );

  const rows = [
    `### Mobile unit coverage (${sources.length} TypeScript files in app, components and lib)`,
    "",
    "| Metric | Covered / total | Coverage |",
    "| --- | ---: | ---: |",
  ];
  for (const key of ["lines", "branches", "functions", "statements"]) {
    let hits = 0;
    let count = 0;
    for (const [file, stats] of Object.entries(files)) {
      const metric = stats?.[key];
      assert.ok(
        Number.isSafeInteger(metric?.covered) &&
          Number.isSafeInteger(metric?.total) &&
          metric.covered >= 0 &&
          metric.covered <= metric.total,
        `Invalid ${key} in ${file}`,
      );
      hits += metric.covered;
      count += metric.total;
    }
    const summary = total?.[key];
    assert.ok(
      count > 0 && summary?.total === count && summary.covered === hits,
      `Invalid ${key} totals`,
    );
    // Istanbul truncates its percentages to two decimal places.
    const pct = summary.pct;
    assert.ok(
      Number.isFinite(pct) &&
        pct >= 0 &&
        pct <= 100 &&
        Math.abs(pct - (hits / count) * 100) <= 0.01,
      `Invalid ${key} percentage`,
    );
    rows.push(`| ${key} | ${hits} / ${count} | ${pct}% |`);
  }
  return rows.join("\n");
}

if (import.meta.main) {
  const report = JSON.parse(readFileSync("coverage/coverage-summary.json", "utf8"));
  const sources = globSync("{app,components,lib}/**/*.{ts,tsx}", {
    exclude: ["**/*.test.{ts,tsx}"],
  });
  console.log(coverageSummary(report, sources));
}
