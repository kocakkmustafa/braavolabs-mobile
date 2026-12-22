import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

// react-native-svg 15.x imports css-select (default export) in its SvgCss code.
// css-select 5.2.2 pulled domutils 3.2.2, which has five open advisories and no
// fixed 3.x; the override moves css-select to 7.0.0 (domutils 4.1.x, ES modules).
// This loads that exact copy the way react-native-svg reaches it and uses the
// same default export, so a Metro or Node load failure shows here too.
// Hoisted install (.npmrc node-linker=hoisted): packages sit in the shared node_modules.
const modules = join(dirname(createRequire(import.meta.url).resolve("react-native-svg/package.json")), "..");
const pkgDir = (name: string) => join(modules, name);
const version = (dir: string) => JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version as string;
const atLeast = (have: string, want: string) => {
  const a = have.split(".").map(Number), b = want.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

describe("react-native-svg css-select chain", () => {
  const cssSelectDir = pkgDir("css-select");
  const fromCssSelect = createRequire(join(cssSelectDir, "package.json"));
  it("resolves css-select 7 and domutils 4.1 or newer (GHSA-42h4-gpjh-8xhf and four more)", () => {
    expect(version(cssSelectDir)).toMatch(/^7\./);
    expect(atLeast(version(pkgDir("domutils")), "4.1.0")).toBe(true);
  });
  it("loads as an ES module and selects like react-native-svg uses it", async () => {
    const { default: cssSelect } = await import(pathToFileURL(fromCssSelect.resolve("css-select")).href);
    const { Document, Element } = await import(pathToFileURL(fromCssSelect.resolve("domhandler")).href);
    const a = new Element("circle", { fill: "red", class: "a" });
    const b = new Element("rect", { stroke: "blue" });
    const root = new Document([a, b]);
    a.parent = b.parent = root;
    // The two selector shapes of react-native-svg's css.js: a tag and an attribute list.
    expect(cssSelect("circle.a", root)).toEqual([a]);
    expect(cssSelect("*[color], *[fill], *[stroke]", root)).toEqual([a, b]);
  });
});
