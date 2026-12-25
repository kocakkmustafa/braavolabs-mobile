import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every catalogue of the app, read as text: key and value of each line. */
const lines = (text: string) => new Map([...text.matchAll(/^\s*"([\w.-]+)":\s*("(?:[^"\\]|\\.)*"),?\s*$/gm)].map((m) => [m[1], JSON.parse(m[2]) as string]));
const catalogues = readFileSync(join(__dirname, "i18n.ts"), "utf8").split(/^const (\w+)[^\n]*= \{$/m).slice(1)
  .reduce<[string, Map<string, string>][]>((all, part, i, parts) => (i % 2 ? [...all, [parts[i - 1], lines(part)]] : all), [])
  .filter(([, texts]) => texts.size > 500);
for (const file of readdirSync(join(__dirname, "locales")).filter((f) => f.endsWith(".ts"))) catalogues.push([file.slice(0, -3), lines(readFileSync(join(__dirname, "locales", file), "utf8"))]);
const english = catalogues.find(([name]) => name === "EN")![1];
/** Names of ours, the same in every language. */
const NAMES = new Set(["settings.versionStamp", "notifications.riskShield", "more.risk"]);

describe("no sentence is left in English", () => {
  it("all fourteen languages are read, each with every text", () => {
    expect(catalogues).toHaveLength(14);
    for (const [name, texts] of catalogues) expect(texts.size, name).toBe(english.size);
  });
  it.each(catalogues.filter(([name]) => name !== "EN"))("%s", (_name, texts) => {
    const left = [...texts].filter(([key, text]) => !NAMES.has(key) && text === english.get(key) && (text.replace(/\{\w+\}/g, "").match(/[A-Za-z]{2,}/g) ?? []).length > 1);
    expect(left).toEqual([]);
  });
});
