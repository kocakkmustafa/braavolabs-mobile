import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// BRA-241 PR-3 test support: compiles the real TypeScript source of a lib module (CommonJS output) and runs
// it with replacement modules supplied by the test (the flag, the API, React hooks). Source files never change.
// `mutate` edits only the compiled text (red-proof); it must change something or it throws.
const repo = new URL("../", import.meta.url);

export function loadModule(rel: string, mods: Record<string, unknown>, mutate?: (code: string) => string): Record<string, any> {
  const source = readFileSync(new URL(rel, repo), "utf8");
  let code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  if (mutate) {
    const mutated = mutate(code);
    if (mutated === code) throw Error(`Mutation did not change ${rel}`);
    code = mutated;
  }
  const exports: Record<string, any> = {};
  const require = (name: string) => {
    if (!(name in mods)) throw Error(`Unexpected import in ${rel}: ${name}`);
    return mods[name];
  };
  runInNewContext(code, { require, exports, Promise, Number, Math, Object });
  return exports;
}

/** Minimal controlled React hook runtime: slots survive across renders, effects re-run when deps change. */
export function hookRuntime() {
  const slots: any[] = [];
  const effects: { deps?: any[]; cleanup?: unknown }[] = [];
  let cursor = 0, effectCursor = 0;
  const same = (a?: any[], b?: any[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  return {
    react: {
      useState: (init: any) => {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === "function" ? init() : init;
        return [slots[i], (v: any) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }];
      },
      useRef: (init: any) => { const i = cursor++; return (slots[i] ??= { current: init }); },
      useEffect: (fn: () => unknown, deps?: any[]) => {
        const i = effectCursor++;
        if (!effects[i] || !same(effects[i].deps, deps)) { (effects[i]?.cleanup as any)?.(); effects[i] = { deps, cleanup: fn() }; }
      },
    },
    begin: () => { cursor = 0; effectCursor = 0; },
    unmount: () => { for (const e of effects) (e?.cleanup as any)?.(); },
  };
}
