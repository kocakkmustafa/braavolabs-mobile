import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, it } from "vitest";
import { commandReview } from "./companion";

it("renders the real Companion row without a decision control or raw text", () => {
  const source = readFileSync(new URL("../app/companion/[id].tsx", import.meta.url), "utf8");
  const row = source.slice(source.indexOf("function EventRow("), source.indexOf("function CompanionSteerComposer("));
  const { outputText } = ts.transpileModule(row, {
    fileName: "row.tsx", compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  });
  const render = runInNewContext(outputText + "\nEventRow", {
    React: { createElement: (type: string, _: unknown, ...children: unknown[]) => [type, ...children] },
    View: "View", Text: "Text", Pressable: "Pressable", radii: {}, commandReview,
    useTheme: () => ({ colors: {} }), useT: () => String, useLocale: () => "tr",
  });
  const event = { type: "approval-request", kind: "command-review.v1", actionId: "review_ap_12345678",
    dialogText: "Review on computer only: ap_12345678", commandRisks: ["destructive", "secret"] };
  const props = { event, cliSession: true, approvalsEnabled: true, decidedActionIds: new Set() };
  const text = JSON.stringify(render(props));
  expect(text).toContain("Veri kaybı");
  expect(text).toContain("Gizli bilgi");
  expect(text).not.toContain("Pressable");
  const malformed = JSON.stringify(render({ ...props, event: { ...event, dialogText: "toy" } }));
  expect(malformed).toContain("Risk bilinmiyor");
  expect(malformed).not.toMatch(/Pressable|toy/);
});
