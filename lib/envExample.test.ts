import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe(".env.example", () => {
  const text = readFileSync(join(__dirname, "..", ".env.example"), "utf8");
  const mockLines = text.split("\n").filter(l => /^EXPO_PUBLIC_\w*MOCK\w*=/.test(l));

  it("declares the mock toggle", () => {
    expect(mockLines.length).toBeGreaterThan(0);
  });

  it("never enables a mock layer by default (production copies must not show fake data)", () => {
    for (const line of mockLines) expect(line.endsWith("=0"), line).toBe(true);
  });
});
