import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DRAFT_PATH_AUTHORITY } from "./draftAuthority";
import { receiveDraft } from "./shareDraft";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
// Drop whole comment lines only (no string-aware parsing needed, nothing hidden inside code lines).
const code = (p: string) => read(p).split("\n").filter(l => !/^\s*(\/\/|\/\*|\*)/.test(l)).join("\n");
const files = (dir: string, ext: RegExp) => readdirSync(join(root, dir)).filter(f => ext.test(f)).map(f => `${dir}/${f}`);

const DRAFT_JS = ["lib/shareDraft.ts", "components/ShareDraftControl.tsx"];
// Every native source of both targets is discovered, so a new file cannot slip past the checks.
const DRAFT_NATIVE = [...files("native/share", /\.(swift|m)$/), ...files("native/shortcuts", /\.(swift|m)$/)];
// What the draft files may import. Anything else (api, store actions, launch gate, aliases) fails.
const JS_IMPORT_ALLOW = [/^react$/, /^react-native$/, /^expo-router$/, /^\.\.\/lib\/(i18n|useTheme|store|shareDraft)$/];

it("pins the documented authority of the draft path", () => {
  expect(DRAFT_PATH_AUTHORITY).toEqual({
    startsJob: false, autoSend: false, intentReadOnly: true, authorizedStart: "lib/templateLaunch.ts",
    explicitStart: "components/DraftWorkflowStart.tsx",
  });
});

it.each(DRAFT_JS)("%s imports only allowed modules and has no start, send or network call", file => {
  const src = code(file);
  const specs = [...src.matchAll(/(?:from|import\(|require\()\s*["'`]([^"'`]+)["'`]/g)].map(m => m[1]);
  for (const spec of specs) {
    const local = file.startsWith("lib/") ? spec.replace(/^\.\//, "../lib/") : spec;
    expect(JS_IMPORT_ALLOW.some(re => re.test(local)), `${file} imports ${spec}`).toBe(true);
  }
  expect(src).not.toMatch(/templateLaunch|triggerRun|launchBlockKey|acknowledgedRunId|fetch\(|api\.|cascade|decideApproval|steerRun|sendMessage/);
});

it.each(DRAFT_NATIVE)("%s has no network, URL, deep-link or outbound call", file => {
  const src = code(file);
  expect(src).not.toMatch(
    /URLSession|URLRequest|NWConnection|openURL|UIApplication\.shared\.open|NSWorkspace|openAppWhenRun|URL\(string:|WKWebView|Process\(|\bsend\(|triggerRun/,
  );
});

it("the Siri/Shortcuts intent set is exactly one read-only count intent", () => {
  const all = files("native/shortcuts", /\.swift$/).map(code).join("\n");
  expect(all.match(/\bAppIntent\b/g)).toHaveLength(1);
  expect(all.match(/\w*Intent\b\s*(,|\{)/g)?.filter(m => !/^(PendingApprovalIntent|AppIntent)/.test(m)) ?? []).toEqual([]);
  expect(all).toMatch(/requestConfirmation/);
  expect(all).not.toMatch(/approve\b|reject|decision|start\w*Run|launch|trigger|execute|submit/i);
});

it("the authorized start does not import the draft path", () => {
  expect(code("lib/templateLaunch.ts")).not.toMatch(/shareDraft|ShareDraft|draftAuthority/);
  for (const screen of ["app/(tabs)/workflows.tsx", "app/workflows/[id].tsx"]) {
    expect(code(screen)).not.toMatch(/shareDraft|ShareDraft/);
  }
});

it("an imported draft only fills the chat input and is wired to nothing else", () => {
  const chat = code("app/chat/index.tsx");
  const m = chat.match(/const importDraft = useCallback\(([\s\S]*?)\}, \[sessionGeneration\]\);/);
  expect(m).not.toBeNull();
  expect(m![1]).toMatch(/setDraft/);
  expect(m![1]).not.toMatch(/send|submit|triggerRun|fetch\(|cascade|api\.|Ref\.current/i);
  expect(chat).toMatch(/<ShareDraftControl [^>]*apply=\{importDraft\}/);
  // send(...) is only called from a button's onPress.
  const sends = [...chat.matchAll(/\bsend\(/g)].map(x => chat.slice(Math.max(0, x.index! - 40), x.index!));
  expect(sends.length).toBeGreaterThan(0);
  for (const before of sends) expect(before).toMatch(/onPress=\{\(\) => void $/);
});

it("the explicit start control sends only from a tap, through the launch gate, and never touches the receive path", () => {
  const src = code(DRAFT_PATH_AUTHORITY.explicitStart);
  expect(src).toMatch(/import \{ acknowledgedRunId, launchBlockKey \} from "\.\.\/lib\/templateLaunch"/);
  expect(src).not.toMatch(/shareDraft"|ShareDraftControl"/);
  // The one effect only scrolls the control to its top and tells the screen that it is open, and the keyboard hook only sets its own flag; none may start anything.
  expect(src.match(/\buseEffect\(/g)).toHaveLength(1);
  expect(src).toContain("useEffect(() => { boxRef.current?.scrollTo({ y: 0, animated: false }); onStep?.(stage.kind !== \"idle\"); }, [stage.kind, onStep]);");
  expect(code("app/chat/index.tsx")).toMatch(/onStep=\{setStarts\}/);
  const hook = code("lib/useKeyboardOpen.ts");
  expect(hook.match(/^import .*$/gm)).toEqual(['import { useEffect, useState } from "react";', 'import { Keyboard } from "react-native";']);
  expect(hook.match(/\buseEffect\(/g)).toHaveLength(1);
  expect(hook).toMatch(/useEffect\(\(\) => \{\s*const subscriptions = \[Keyboard\.addListener/);
  expect(src.match(/triggerRun\(/g)).toHaveLength(1);
  // start(...) is only called from a button's onPress.
  const starts = [...src.matchAll(/\bstart\(/g)].map(x => src.slice(Math.max(0, x.index! - 40), x.index!));
  expect(starts).toHaveLength(1);
  expect(starts[0]).toMatch(/onPress=\{\(\) => void $/);
});

it("receiving a draft calls apply with text only and nothing else", () => {
  const calls: unknown[][] = [];
  const port = {
    arm: (reply: (t: string) => void) => reply("tok"),
    cancel: () => {},
    take: (_t: string, reply: (t: string) => void) => reply("Run the deploy workflow now"),
  };
  const flow = receiveDraft(port, () => true, (...a) => calls.push(a), () => {});
  flow.arm();
  flow.take();
  expect(calls).toEqual([["Run the deploy workflow now"]]);
});
