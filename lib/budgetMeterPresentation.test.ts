import {readFileSync} from "node:fs";
import {URL} from "node:url";
import {runInNewContext} from "node:vm";
import ts from "typescript";
import {expect,it} from "vitest";
import {currency} from "./format";
import {getPalette} from "./palette";
const file="app/runs/[id].tsx",source=ts.createSourceFile(file,readFileSync(new URL(`../${file}`,import.meta.url),"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const functions=["fmtSpendUsd","BurnMeterCard"].map(name=>source.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name)!.getText(source));
const code=ts.transpileModule(functions.join("\n"),{compilerOptions:{jsx:ts.JsxEmit.React,jsxFactory:"element"}}).outputText;
const render=runInNewContext(code+"\nBurnMeterCard;",{currency,useTheme:()=>({colors:getPalette("light")}),View:"View",Text:"Text",GlassCard:"GlassCard",StatusDot:"StatusDot",element:(type:unknown,props:any,...children:any[])=>({type,props:props??{},children})});
const nodes=(n:any):any[]=>Array.isArray(n)?n.flatMap(nodes):n?.children?[n,...n.children.flatMap(nodes)]:[];
it.each([[NaN,10,null],[Infinity,10,null],[1,Infinity,null],[1,10,"10%"],[-1,10,"0%"],[30,10,"100%"],[0,10,"0%"]] as const)("actual budget meter cost=%s budget=%s emits bounded truthful geometry %s",(cost,budget,width)=>{
  const tree=render({costUsd:cost,budgetUsd:budget,live:false,t:(key:string)=>key}),all=nodes(tree);
  const fills=all.filter(n=>n.props.style?.height==="100%");
  expect(fills.map(n=>n.props.style.width)).toEqual(width===null?[]:[width]);
  if(width===null)expect(all.some(n=>n.children.includes("cost.statusUnder"))).toBe(false);
  if(!Number.isFinite(cost))expect(all.some(n=>n.children.includes("—"))).toBe(true);
});
