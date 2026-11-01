import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const file = ts.createSourceFile("poll.ts", readFileSync(new URL("./useFocusPoll.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
const fn = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "useFocusPoll")!;
const code = ts.transpileModule(fn.getText(file), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;

// Actual hook source; native focus/AppState and timers are controlled boundaries.
function hook(fetcher: (signal?: AbortSignal) => Promise<unknown>) {
  let cleanup!: () => void;
  let change!: (state: string) => void;
  const updated = vi.fn();
  const context = { exports: {} as any, AbortController, Date, setTimeout, clearTimeout,
    useState: () => [null, updated], useRef: (current: unknown) => ({ current }), useCallback: (callback: unknown) => callback,
    useFocusEffect: (effect: () => () => void) => { cleanup = effect(); },
    AppState: { currentState: "active", addEventListener: (_event: string, callback: typeof change) => { change = callback; return { remove: vi.fn() }; } },
  };
  runInNewContext(code, context);
  const result = context.exports.useFocusPoll(fetcher, { intervalMs: 100 });
  return { background: () => change("background"), foreground: () => change("active"), cleanup: () => cleanup(), updated, result };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("focus poll lifecycle with actual hook source", () => {
  it("never overlaps a slow read, aborts on background and resumes once", async () => {
    let finish!: () => void;
    const fetcher = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; })).mockResolvedValue(undefined);
    const f = hook(fetcher);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    f.background(); expect(fetcher.mock.calls[0][0].aborted).toBe(true);
    finish(); await vi.advanceTimersByTimeAsync(1000);
    expect(fetcher).toHaveBeenCalledTimes(1); expect(f.updated).not.toHaveBeenCalled();
    f.foreground(); await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    f.cleanup(); await vi.advanceTimersByTimeAsync(1000);
    await f.result.refresh();
    expect(fetcher).toHaveBeenCalledTimes(2); expect(vi.getTimerCount()).toBe(0);
  });

  it("waits after completion and backs off failed reads", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue(undefined);
    const f = hook(fetcher);
    await vi.advanceTimersByTimeAsync(1); expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(198); expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2); expect(fetcher).toHaveBeenCalledTimes(2);
    f.cleanup();
  });
});
