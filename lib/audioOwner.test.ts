import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { claimAudio } from "./audioOwner";
import type { RecognitionModule } from "./voice";

const source = readFileSync("components/VoiceControls.tsx", "utf8");
const hook = source.slice(source.indexOf("function useAudioSession"), source.indexOf("function IconMic"));
const compiled = ts.transpileModule(hook, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture() {
  let generation = 4;
  let blur = () => {};
  let background = (_next: string) => {};
  let auth = () => {};
  let unmount = () => {};
  const remove = vi.fn();
  const begin = runInNewContext(compiled + "\nuseAudioSession().begin", {
    AbortController, claimAudio,
    useNavigation: () => ({ isFocused: () => true, addListener: (_: string, fn: typeof blur) => { blur = fn; return remove; } }),
    AppState: { currentState: "active", addEventListener: (_: string, fn: typeof background) => { background = fn; return { remove }; } },
    getAuthSessionSnapshot: () => ({ generation, token: true }),
    isAuthSessionCurrent: (old: { generation: number }) => old.generation === generation,
    useAppStore: Object.assign(() => generation, { subscribe: (fn: typeof auth) => { auth = fn; return remove; } }),
    useState: () => [false, vi.fn()], useRef: () => ({ current: null }),
    useLayoutEffect: (setup: () => typeof unmount) => { unmount = setup(); },
  });
  return { begin, remove, blur: () => blur(), background: () => background("inactive"),
    account: () => { generation++; auth(); }, refresh: () => auth(), unmount: () => unmount() };
}

it.each(["blur", "background", "account", "unmount"] as const)("cancels the actual control hook on %s", reason => {
  const f = fixture();
  const old = f.begin();
  expect(old.current()).toBe(true);
  f.refresh();
  expect(fixture().begin()).toBeUndefined();
  f[reason]();
  expect(old.signal.aborted).toBe(true);
  expect(old.current()).toBe(false);
  expect(f.remove).toHaveBeenCalledTimes(3);
  const next = fixture().begin();
  old.finish();
  expect(next.current()).toBe(true);
  next.cancel();
});

it("reserves the microphone until the interrupted recognizer reports end", () => {
  let end = () => {};
  const lease = claimAudio()!;
  lease.abortMic({ abort: vi.fn(), addListener: (_: string, cb: typeof end) => {
    end = cb;
    return { remove: vi.fn() };
  } } as unknown as RecognitionModule);
  expect(claimAudio()).toBeNull();
  end();
  const next = claimAudio()!;
  expect(next).toBeTruthy();
  next.release();
});
