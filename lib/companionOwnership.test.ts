import { URL } from "node:url";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { companionScopeKey, mergeSessionEvents, relayStatusTone, type SessionEvent } from "./companion";

// Actual wrapper source executed with controlled selectors and retained refs.
// This exercises the first render boundary, not native navigator scheduling.
function gate(which: "index" | "[id]") {
  const path = new URL(`../app/companion/${which}.tsx`, import.meta.url);
  const source = ts.createSourceFile(path.pathname, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const name = which === "index" ? "CompanionListScreen" : "CompanionDetailScreen";
  const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)!;
  const code = ts.transpileModule(fn.getText(source), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText;
  let state = { sessionGeneration: 1, token: "A", user: { id: "A" }, tenantId: "t-A", hydrated: true };
  let id = "session-A";
  const retained = { current: "" };
  const context = { exports: {} as any, useAppStore: (selector: any) => selector(state), useRef: () => retained,
    useLocalSearchParams: () => ({ id, label: "UNTRUSTED-PRIVATE-LABEL", cwd: "UNTRUSTED-PRIVATE-CWD" }), companionScopeKey,
    Redirect: "Redirect", CompanionListBody: "ListBody", CompanionDetailBody: "DetailBody",
    element: (type: string, props: any) => ({ type, props }) };
  runInNewContext(code, context);
  return { render: () => context.exports.default(), change: (next: Partial<typeof state>) => { state = { ...state, ...next }; }, resource: (value: string) => { id = value; }, retained };
}

describe("Companion first-frame owner/resource boundary", () => {
  it.each(["index", "[id]"] as const)("%s remounts every new owner generation but preserves token refresh", which => {
    const f = gate(which); const a = f.render();
    f.change({ token: "rotated-A" }); expect(f.render().props.key).toBe(a.props.key);
    f.change({ token: "B", user: { id: "B" }, tenantId: "t-B", sessionGeneration: 2 });
    const b = f.render(); expect(b.props.key).not.toBe(a.props.key); expect(f.retained.current).toBe(b.props.key);
    f.change({ token: "A", user: { id: "A" }, tenantId: "t-A", sessionGeneration: 3 });
    expect(f.render().props.key).not.toBe(a.props.key);
  });
  it("hides private children before hydration and on logout", () => {
    const f = gate("[id]"); f.change({ hydrated: false }); expect(f.render()).toBeNull();
    f.change({ hydrated: true, token: "" }); expect(f.render().type).toBe("Redirect");
  });
  it("session changes remount cursor/composer/decision state and never pass query metadata", () => {
    const f = gate("[id]"); const a = f.render(); f.resource("session-B"); const b = f.render();
    expect(b.props.key).not.toBe(a.props.key); expect(b.props.sessionId).toBe("session-B");
    expect(JSON.stringify(b)).not.toContain("UNTRUSTED");
  });
  it("separates registry active records from running-agent activity", () => {
    expect(relayStatusTone("active")).toBe("muted");
    expect(relayStatusTone("running")).toBe("cyan");
  });
  it("retains only a declared finite event tail without changing the poll cursor", () => {
    const events = Array.from({ length: 900 }, (_, i): SessionEvent => ({ sessionId: "s", seq: i + 1, ts: "x", type: "audit", summary: String(i) }));
    const tail = mergeSessionEvents([], events);
    expect(tail).toHaveLength(500); expect(tail[0].seq).toBe(401); expect(tail.at(-1)?.seq).toBe(900);
  });
});
