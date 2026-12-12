import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// BRA-064: the repo entry docs (CLAUDE.md, AGENTS.md) must not carry the old
// "founder approval" gates. Only five things wait for the founder's own word:
// new spend, irreversible deletion of live data, entering a secret, the public
// 2.0 store release, and a price/subscription change. Any other line that
// mentions the founder is a stale gate and fails here (repo-external rules).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = ["CLAUDE.md", "AGENTS.md"] as const;

const FIVE = ["yeni para", "geri alınamaz silme", "sır girme", "halka aç", "fiyat/abonelik"];
const STALE_PHRASES = [
  "kurucu onayı",
  "kurucu kararı",
  "kurucuya sor",
  "kurucu-kapı",
  "Karar — Tam yetki",
  "Karar — RBAC",
];

const lines = (file: string) => readFileSync(resolve(ROOT, file), "utf8").split("\n");

describe.each(DOCS)("%s founder-gate language (BRA-064)", (file) => {
  it("has none of the retired approval phrases", () => {
    const hits = lines(file)
      .map((text, i) => ({ n: i + 1, text }))
      .filter(({ text }) => STALE_PHRASES.some((p) => text.toLowerCase().includes(p.toLowerCase())));
    expect(hits.map((h) => `${file}:${h.n}`)).toEqual([]);
  });

  it("mentions the founder only next to one of the five founder-word items", () => {
    const hits = lines(file)
      .map((text, i) => ({ n: i + 1, text }))
      .filter(({ text }) => /kurucu/i.test(text))
      .filter(({ text }) => !FIVE.some((item) => text.toLowerCase().includes(item)));
    expect(hits.map((h) => `${file}:${h.n}`)).toEqual([]);
  });
});

describe("the five founder-word items stay written down", () => {
  it("CLAUDE.md lists all five", () => {
    const text = readFileSync(resolve(ROOT, "CLAUDE.md"), "utf8").toLowerCase();
    for (const item of FIVE) expect(text).toContain(item);
  });
});
