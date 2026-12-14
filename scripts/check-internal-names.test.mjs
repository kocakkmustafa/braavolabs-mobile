import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findInternalNames, scanInternalNames } from "./check-internal-names.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "check-internal-names.mjs");
const names = (text, file = "app/x.tsx") => findInternalNames(text, file).map((v) => v.name.toLowerCase());

test("locale value with a capitalised internal name is caught with its line", () => {
  const v = findInternalNames('export default {\n  title: "Forge console",\n};\n', "lib/locales/en.ts");
  assert.equal(v.length, 1);
  assert.equal(v[0].line, 2);
  assert.equal(v[0].file, "lib/locales/en.ts");
  assert.equal(v[0].name.toLowerCase(), "forge");
});

test("JSX text is caught", () => {
  assert.deepEqual(names("const A = () => <Text>Welcome to aicos</Text>;"), ["aicos"]);
});

test("string attribute is caught", () => {
  assert.deepEqual(names('const A = () => <View accessibilityLabel="braavo-core" />;'), ["braavo-core"]);
});

test("single-quoted, double-quoted and backtick strings are caught", () => {
  assert.deepEqual(names("const a = 'ai-company-os';"), ["ai-company-os"]);
  assert.deepEqual(names('const a = "braavo_core";'), ["braavo_core"]);
  assert.deepEqual(names("const a = `hello FORGE`;"), ["forge"]);
});

test("template literal text is caught, expression identifiers are not", () => {
  assert.deepEqual(names("const a = `x ${forge} aicos`;"), ["aicos"]);
});

test("comments are ignored (apostrophes in comments must not open a string)", () => {
  assert.deepEqual(names("// forge is internal\nconst a = 1; /* aicos\n braavo-core */"), []);
  assert.deepEqual(names("{/* forge */}"), []);
  assert.deepEqual(names("const a = 1; // don't touch forge\nconst b = 2;"), []);
  assert.deepEqual(names("/* don't use aicos */ const a = 1;\nconst b = 2;"), []);
  assert.deepEqual(names("const A = () => <Text>hi {/* it's aicos */} there</Text>;"), []);
});

test("string escapes are separators, not glued to the next letter", () => {
  assert.deepEqual(names('const a = "Reset\\nForge";'), ["forge"]);
  assert.deepEqual(names('const a = "Tab\\tAICOS";'), ["aicos"]);
  assert.deepEqual(names("const a = 'x\\r\\nbraavo-core';"), ["braavo-core"]);
});

test("unicode and hex escapes decode to the real character", () => {
  assert.deepEqual(names('const a = "\\u0046orge";'), ["forge"]);
  assert.deepEqual(names('const a = "\\x46orge";'), ["forge"]);
  assert.deepEqual(names('const a = "\\u{46}orge";'), ["forge"]);
});

test("JSX text next to {expression} is scanned on both sides", () => {
  assert.deepEqual(names("const A = () => <Text>{n} forge items</Text>;"), ["forge"]);
  assert.deepEqual(names("const A = () => <Text>Forge {x}</Text>;"), ["forge"]);
  assert.deepEqual(names("const A = () => <Text>a {x} b {y} aicos</Text>;"), ["aicos"]);
  assert.deepEqual(names("const A = () => <Text>{n} forged items</Text>;"), []);
});

test("string constants inside a template ${...} expression are scanned", () => {
  assert.deepEqual(names('const a = `${ok ? "Forge" : "x"}`;'), ["forge"]);
  assert.deepEqual(names("const a = `a ${b}\n${c ? 'aicos' : ''}`;"), ["aicos"]);
  assert.equal(findInternalNames("const a = `a\n${c ? 'aicos' : ''}`;", "app/x.tsx")[0].line, 2);
  assert.deepEqual(names("const a = `${forge} ${x ? 'ok' : 'no'}`;"), []);
});

test("braces inside strings or comments in a template expression do not shift later JSX text", () => {
  const jsx = "\nconst A = () => <Text>Forge</Text>;";
  assert.deepEqual(names('const a = `${c ? "{" : ""}`;' + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${c ? '}' : ''}`;" + jsx), ["forge"]);
  assert.deepEqual(names('const a = `${c ? "{" : "}"}`;' + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${c /* { */ ? 1 : 2}`;" + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${c ? `{${d}` : ''}`;" + jsx), ["forge"]);
  assert.deepEqual(names('const a = `${c ? "{ Forge" : ""}`;'), ["forge"]);
});

test("regex literals in a template expression are not strings or braces", () => {
  const jsx = "\nconst A = () => <Text>Forge</Text>;";
  assert.deepEqual(names("const a = `${s.replace(/'/g, \"\")}`;" + jsx), ["forge"]);
  assert.deepEqual(names('const a = `${s.replace(/"/g, "")}`;' + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${s.replace(/`/g, '')}`;" + jsx), ["forge"]);
  assert.deepEqual(names('const a = `${s.replace(/{/g, "")}`;' + jsx), ["forge"]);
  assert.deepEqual(names('const a = `${s.replace(/[/}]/g, "")}`;' + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${s.replace(/\\//g, '')}`;" + jsx), ["forge"]);
  // division is not a regex
  assert.deepEqual(names("const a = `${x / 2} ${y / 3}`;" + jsx), ["forge"]);
});

test("template expression skipping handles // comments and backslash escapes exactly", () => {
  const tail = "\nconst forge = 1;\nconst A = () => <Text>Forge</Text>;";
  // identifier `forge` after the template must stay code (a swallowed tail would flag it)
  assert.deepEqual(names("const a = `${c // {\n}`;" + tail), ["forge"]);
  assert.deepEqual(names('const a = `${c ? "\\"{" : ""}`;' + tail), ["forge"]);
  assert.deepEqual(names("const a = `${c ? '\\'{' : ''}`;" + tail), ["forge"]);
  assert.deepEqual(names("const a = `${c ? `\\`{` : ''}`;" + tail), ["forge"]);
  assert.deepEqual(names("const a = `${c ? `\\${{` : ''}`;" + tail), ["forge"]);
});

test("an apostrophe in JSX text does not open a string", () => {
  assert.deepEqual(names("const A = () => <Text>Forge's plan</Text>;"), ["forge"]);
  assert.deepEqual(names("const A = () => <Text>Don't {x} Forge</Text>;"), ["forge"]);
  assert.deepEqual(names("const A = () => <Text>it's</Text>;\nconst B = () => <Text>Forge</Text>;"), ["forge"]);
  assert.deepEqual(names("const A = () => <Text>users' aicos</Text>;"), ["aicos"]);
});

test("a quote that does not close on its line is plain text, not a string", () => {
  assert.deepEqual(names("const A = () => <Text>say \"hi {x} Forge</Text>;"), ["forge"]);
});

test("an apostrophe glued to a word is text even when a later quote closes it (glue rule alone)", () => {
  // without the glue rule the two apostrophes would pair up and swallow `const forge` as string text
  assert.deepEqual(names("const A = () => <Text>Don't</Text>; const forge = 1; const s = 'a';"), []);
  assert.deepEqual(names("const A = () => <Text>Forge's</Text>; const s = 'a';"), ["forge"]);
});

test("an unclosed quote on a line is text (unclosed rule alone)", () => {
  // without the unclosed rule the rest of the line would become string text and flag `forge`
  assert.deepEqual(names('const A = () => <Text>say "hi</Text>; const forge = 1;'), []);
  assert.deepEqual(names("const A = () => <Text>say 'hi</Text>; const forge = 1;"), []);
});

test("a quote glued to a keyword in code opens a string; JSX apostrophes still do not", () => {
  assert.deepEqual(names("function f() { return'Forge'; }"), ["forge"]);
  assert.deepEqual(names("switch (x) { case'Forge': break; }"), ["forge"]);
  assert.deepEqual(names("const a = typeof'aicos';"), ["aicos"]);
  assert.deepEqual(names("const A = () => <Text>Forge's</Text>;"), ["forge"]);
  assert.deepEqual(names("const A = () => <Text>Don't</Text>; const forge = 1; const s = 'a';"), []);
  assert.deepEqual(names("const undo = 1; const s = undo'x';"), []);
});

test("a `/` after ++, --, ), ], an identifier or a number is a division, not a regex", () => {
  const jsx = "\nconst A = () => <Text>Forge</Text>;";
  assert.deepEqual(names("const a = `${x++ / 2} / ${y}`;" + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${x-- / 2} / ${y}`;" + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${(x) / 2} / ${y}`;" + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${x[0] / 2} / ${y}`;" + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${x / 2} / ${y}`;" + jsx), ["forge"]);
  assert.deepEqual(names("const a = `${3 / 2} / ${y}`;" + jsx), ["forge"]);
});

test("a `://` in a URL is not a comment, but a spaced `a:// note` in code is", () => {
  assert.deepEqual(names("const A = () => <Text>x a:// Forge</Text>;"), ["forge"]);
  assert.deepEqual(names("const A = () => <Text>see http://x Forge</Text>;"), ["forge"]);
  assert.deepEqual(names('const a = "a:// forge";'), ["forge"]);
  // a comment right after a colon must not open a string and hide the rest of the file
  const jsx = "\nconst A = () => <Text>Forge</Text>;";
  assert.deepEqual(names("const o = {a:// it's a note\n};" + jsx), ["forge"]);
  assert.deepEqual(names("const o = {a:// stray ` tick\n};" + jsx), ["forge"]);
  assert.deepEqual(names("const o = {a:// aicos note\n};"), []);
});

test("an internal name inside a URL in user-facing text is still a leak", () => {
  assert.deepEqual(names('const a = "https://forge.example.com/docs";'), ["forge"]);
  assert.deepEqual(names("const A = () => <Text>See https://aicos.example.com</Text>;"), ["aicos"]);
});

test("a comment marker inside a string does not hide the rest of the line", () => {
  assert.deepEqual(names('const u = "http://x"; const n = "forge";'), ["forge"]);
});

test("longer words are not caught", () => {
  assert.deepEqual(names('const a = "forgetAllSessions forged forget Fire-and-forget";'), []);
  assert.deepEqual(names("const forgetAllSessions = () => 1;"), []);
});

test("import paths and identifiers are not scanned", () => {
  assert.deepEqual(names('import x from "./forge/aicos";\nimport "braavo-core";\nconst forge = 1;'), []);
  assert.deepEqual(names('export { y } from "../forge";\nconst z = require("aicos");'), []);
});

test("scan covers lib/i18n.ts, lib/locales, app and components; skips tests and other dirs", () => {
  const root = mkdtempSync(join(tmpdir(), "names-"));
  const put = (rel, text) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  put("lib/i18n.ts", 'export const a = "Forge";\n');
  put("lib/locales/tr.ts", 'export default { a: "aicos" };\n');
  put("app/(tabs)/a.tsx", "export default () => <Text>braavo_core</Text>;\n");
  put("components/B.tsx", 'export const B = () => <V label="ai-company-os" />;\n');
  put("components/B.test.tsx", 'const t = "forge";\n');
  put("lib/other.ts", 'const t = "forge";\n');
  const r = scanInternalNames(root);
  assert.equal(r.violations.length, 4);
  assert.equal(r.files, 4);
});

test("a missing scan directory is tolerated but an empty surface is not silent", () => {
  const root = mkdtempSync(join(tmpdir(), "names-"));
  const r = scanInternalNames(root);
  assert.equal(r.files, 0);
});

test("the real repository has 0 violations", () => {
  const r = scanInternalNames(join(HERE, ".."));
  assert.ok(r.files > 0, "scan surface must not be empty");
  assert.deepEqual(r.violations, []);
});

test("CLI exits 1 with file:line and name on a violation, 0 when clean", () => {
  const bad = mkdtempSync(join(tmpdir(), "names-"));
  mkdirSync(join(bad, "components"), { recursive: true });
  writeFileSync(join(bad, "components", "A.tsx"), 'export const a = "Forge";\n');
  const r = spawnSync(process.execPath, [SCRIPT, bad], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /components[\\/]A\.tsx:1: .*forge/i);
  const ok = spawnSync(process.execPath, [SCRIPT, join(HERE, "..")], { encoding: "utf8" });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /check-internal-names: ok/);
});
