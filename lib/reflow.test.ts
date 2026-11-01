import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { getPalette } from "./palette";
// Actual shared JSX with controlled native nodes, not a native layout/AT test.
const source = ts.createSourceFile("SectionHead.tsx", readFileSync(new URL("../components/SectionHead.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const fn = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "SectionHead")!;
const code = ts.transpileModule(fn.getText(source), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText;
it.each(["light", "dark"] as const)("%s section title permits reflow and action exposes its full name and 48-point target", mode => {
  const render = runInNewContext(code + "\nSectionHead;", { exports: {}, View: "View", Text: "Text", Pressable: "Pressable", useTheme: () => ({ colors: getPalette(mode) }), element: (type: string, props: any, ...children: any[]) => ({ type, props, children }) });
  const onAction = vi.fn(), action = "सभी गतिविधियाँ देखें · 모든 활동 보기 · 查看所有活动";
  const tree = render({ title: "A long translated section heading", action, onAction });
  expect(tree.props.style.flexWrap).toBe("wrap");
  expect(tree.children[0].props.style).toMatchObject({ flexShrink: 1, letterSpacing: 0 });
  const button = tree.children[1]; expect(button.props).toMatchObject({ accessibilityRole: "button", accessibilityLabel: action, accessibilityState: { disabled: false }, style: { minWidth: 48, minHeight: 48 } });
  button.props.onPress(); expect(onAction).toHaveBeenCalledOnce();
  expect(render({ title: "Title", action }).children[1].props.accessibilityState.disabled).toBe(true);
});

for (const [file, name, label] of [["app/runs/[id].tsx", "SteerComposer", "runDetail.steerPlaceholder"], ["app/companion/[id].tsx", "CompanionSteerComposer", "companion.steerPlaceholder"]]) {
  it.each(["light", "dark"] as const)(`${name} %s gives its input a persistent name and its disabled send a 48-point target`, mode => {
    const source = ts.createSourceFile(file, readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const fn = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name)!;
    const code = ts.transpileModule(fn.getText(source), { compilerOptions: { jsx: ts.JsxEmit.React, jsxFactory: "element" } }).outputText;
    const render = runInNewContext(code + `\n${name};`, { useT: () => (key: string) => key, useTheme: () => ({ colors: getPalette(mode) }), ...Object.fromEntries(["View", "Text", "TextInput", "Pressable", "LinearGradient"].map(name => [name,name])), element: (type: string, props: any, ...children: any[]) => ({type,props,children}) });
    const nodes = (n: any): any[] => Array.isArray(n) ? n.flatMap(nodes) : n?.children ? [n,...n.children.flatMap(nodes)] : [];
    const tree = render({ value: "", busy: true, feedback: null, onSend: vi.fn(), onChange: vi.fn() });
    const input = nodes(tree).find(n => n.type === "TextInput"), button = nodes(tree).find(n => n.type === "Pressable");
    expect(input.props.accessibilityLabel).toBe(label);
    expect(button.props).toMatchObject({accessibilityRole:"button",accessibilityState:{disabled:true},disabled:true});
    expect(button.props.style({pressed:false})).toMatchObject({minWidth:48,minHeight:48});
  });
}
