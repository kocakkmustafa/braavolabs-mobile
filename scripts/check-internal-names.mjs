#!/usr/bin/env node
// BRA-031: internal product/code names must not appear in user-facing mobile text.
// Scanned surface: every string value in lib/i18n.ts and lib/locales/*.ts, and string
// constants plus JSX text in app/**/*.tsx and components/**/*.tsx. Comments, import paths,
// identifiers and *.test.* files are not scanned. Whole words only, case-insensitive, so
// `forget`, `forged` and `forgetAllSessions` pass. Zero dependencies (node built-ins only).
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const NAME = /(?<![A-Za-z0-9_])(forge|aicos|ai-company-os|braavo-core|braavo_core)(?![A-Za-z0-9_])/gi;
const IMPORT_CTX = /(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*$/;

// Split source into string literals (value + line) and a "code" copy where comments and
// string contents are blanked out (newlines kept) so JSX text can be located by line.
function tokenize(text) {
  const strings = [];
  let code = "";
  let line = 1;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === "/" && d === "/" && text[i - 1] !== ":") {
      // (`://` is a URL inside JSX text, not a comment)
      while (i < n && text[i] !== "\n") {
        code += " ";
        i += 1;
      }
    } else if (c === "/" && d === "*") {
      code += "  ";
      i += 2;
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") {
          line += 1;
          code += "\n";
        } else code += " ";
        i += 1;
      }
      if (i < n) {
        code += "  ";
        i += 2;
      }
    } else if (c === '"' || c === "'" || c === "`") {
      const startLine = line;
      const skip = IMPORT_CTX.test(code);
      let value = "";
      code += c;
      i += 1;
      let depth = 0;
      let exprStart = 0;
      let exprLine = 0;
      while (i < n) {
        const e = text[i];
        if (e === "\\") {
          const next = text[i + 1] ?? "";
          let len = 2;
          let decoded = next;
          if (/[ntrbfv0\n]/.test(next)) decoded = " "; // control escapes separate words
          else if (next === "\r") decoded = " ";
          else if (next === "u" || next === "x") {
            const m = (next === "u" ? /^\\u(?:\{([0-9a-fA-F]+)\}|([0-9a-fA-F]{4}))/ : /^\\x([0-9a-fA-F]{2})/).exec(
              text.slice(i, i + 12),
            );
            if (m) {
              const cp = parseInt(m[1] ?? m[2], 16);
              if (cp <= 0x10ffff) {
                decoded = String.fromCodePoint(cp);
                len = m[0].length;
              }
            }
          }
          if (depth === 0) value += decoded;
          for (let k = 0; k < len; k++) {
            if (text[i + k] === "\n") {
              line += 1;
              code += "\n";
            } else code += " ";
          }
          i += len;
          continue;
        }
        if (c !== "`" && e === "\n") break; // unterminated: stop at end of line
        if (c === "`" && depth === 0 && e === "$" && text[i + 1] === "{") {
          depth = 1;
          exprStart = i + 2;
          exprLine = line;
          code += "  ";
          i += 2;
          continue;
        }
        if (depth > 0) {
          if (e === "{") depth += 1;
          else if (e === "}") {
            depth -= 1;
            if (depth === 0) {
              // string constants inside the expression are user-facing too
              for (const s of tokenize(text.slice(exprStart, i)).strings) {
                strings.push({ value: s.value, line: exprLine + s.line - 1 });
              }
              value += " ";
            }
          }
        } else if (e === c) {
          break;
        } else {
          value += e;
        }
        if (e === "\n") {
          line += 1;
          code += "\n";
        } else code += " ";
        i += 1;
      }
      if (i < n && text[i] === c) {
        code += c;
        i += 1;
      }
      if (!skip) strings.push({ value, line: startLine });
    } else {
      if (c === "\n") line += 1;
      code += c;
      i += 1;
    }
  }
  return { strings, code };
}

function lineOf(code, index) {
  let l = 1;
  for (let i = 0; i < index; i++) if (code[i] === "\n") l += 1;
  return l;
}

function hits(value, baseLine, file, out) {
  NAME.lastIndex = 0;
  let m;
  while ((m = NAME.exec(value))) {
    const extra = (value.slice(0, m.index).match(/\n/g) ?? []).length;
    out.push({ file, line: baseLine + extra, name: m[1] });
  }
}

export function findInternalNames(text, file) {
  const { strings, code } = tokenize(text);
  const out = [];
  for (const s of strings) hits(s.value, s.line, file, out);
  if (/\.tsx$/.test(file)) {
    // text between a `>` or `}` and the next `<` or `{` (lookahead keeps the boundary
    // available to the next match, so `{a} x {b} y` yields both pieces). Strings are blanked.
    const jsx = /[>}]([^<>{}]*)(?=[<{])/g;
    let m;
    while ((m = jsx.exec(code))) {
      if (!/[A-Za-z]/.test(m[1])) continue;
      hits(m[1], lineOf(code, m.index + 1), file, out);
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

function walk(dir, out) {
  let names;
  try {
    names = readdirSync(dir).sort();
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
  for (const name of names) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
}

export function listScanFiles(root) {
  const all = [];
  for (const d of ["lib/locales", "app", "components"]) walk(join(root, d), all);
  const files = all.filter((p) => {
    const rel = relative(root, p).split("\\").join("/");
    if (/\.test\.[^/]*$/.test(rel)) return false;
    if (rel.startsWith("lib/locales/")) return /\.ts$/.test(rel);
    return /\.tsx$/.test(rel);
  });
  try {
    statSync(join(root, "lib", "i18n.ts"));
    files.push(join(root, "lib", "i18n.ts"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return files;
}

export function scanInternalNames(root) {
  const files = listScanFiles(root);
  const violations = [];
  for (const f of files) {
    violations.push(...findInternalNames(readFileSync(f, "utf8"), relative(root, f)));
  }
  return { files: files.length, violations };
}

function main() {
  const root = resolve(process.argv[2] ?? process.cwd());
  const { files, violations } = scanInternalNames(root);
  if (files === 0) {
    console.error("check-internal-names: no files to scan (fail closed)");
    return 1;
  }
  for (const v of violations) {
    console.error(`${v.file}:${v.line}: internal name in user-facing text: ${v.name}`);
  }
  if (violations.length > 0) return 1;
  console.log(`check-internal-names: ok (${files} files, 0 internal names)`);
  return 0;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = main();
}
