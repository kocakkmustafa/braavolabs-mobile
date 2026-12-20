import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { DRAFT_PATH_AUTHORITY } from "./draftAuthority";
import { receiveDraft } from "./shareDraft";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
// Strip comments so prose cannot trip or hide a check.
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const DRAFT_JS = ["lib/shareDraft.ts", "components/ShareDraftControl.tsx"];
const DRAFT_NATIVE = [
  "native/share/DraftBox.swift", "native/share/ShareBridge.swift", "native/share/SharePreview.swift",
  "native/share/ShareViewController.swift", "native/shortcuts/ApprovalShortcut.swift",
];

it("pins the documented authority of the draft path", () => {
  expect(DRAFT_PATH_AUTHORITY).toEqual({
    startsJob: false, autoSend: false, intentReadOnly: true, authorizedStart: "lib/templateLaunch.ts",
  });
});

it.each(DRAFT_JS)("%s cannot reach a start, send or network call", file => {
  const src = code(file);
  expect(src).not.toMatch(/templateLaunch|triggerRun|from "\.\.?\/(\.\.\/)?lib\/api"|from "\.\/api"|fetch\(|launchBlockKey|acknowledgedRunId/);
});

it.each(DRAFT_NATIVE)("%s has no network, URL or outbound call", file => {
  const src = code(file);
  expect(src).not.toMatch(/URLSession|URLRequest|NWConnection|openURL|WKWebView|Process\(|\bsend\(|triggerRun/);
});

it("the Siri/Shortcuts intent is read-only: one count, no decision or start intent", () => {
  const src = code("native/shortcuts/ApprovalShortcut.swift");
  expect(src.match(/: AppIntent\b/g)).toHaveLength(1);
  expect(src).toMatch(/requestConfirmation/);
  expect(src).not.toMatch(/approve|reject|decision|start\w*Run|launch/i);
});

it("the authorized start does not import the draft path", () => {
  expect(code("lib/templateLaunch.ts")).not.toMatch(/shareDraft|ShareDraft|draftAuthority/);
  for (const screen of ["app/(tabs)/workflows.tsx", "app/workflows/[id].tsx"]) {
    expect(code(screen)).not.toMatch(/shareDraft|ShareDraft/);
  }
});

it("an imported draft only fills the chat input: importDraft sets text and never sends", () => {
  const chat = code("app/chat/index.tsx");
  const m = chat.match(/const importDraft = useCallback\(([\s\S]*?)\}, \[sessionGeneration\]\);/);
  expect(m).not.toBeNull();
  expect(m![1]).toMatch(/setDraft/);
  expect(m![1]).not.toMatch(/send\(|triggerRun|fetch\(/);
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
