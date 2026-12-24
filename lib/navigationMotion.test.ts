import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { expect, it, vi } from "vitest";

for(const [file,name] of [["app/_layout.tsx","RootStack"],["app/(auth)/_layout.tsx","AuthLayout"]]){
  it.each([true,false])(`${name} configures native-stack animation for reduced-motion=%s`,reduced=>{
    const source=ts.createSourceFile(file,readFileSync(new URL(`../${file}`,import.meta.url),"utf8"),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
    const fn=source.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name)!;
    const code=ts.transpileModule(fn.getText(source),{compilerOptions:{jsx:ts.JsxEmit.React,jsxFactory:"element",jsxFragmentFactory:"Fragment",module:ts.ModuleKind.CommonJS}}).outputText;
    const push=vi.fn(),Stack={Screen:"Screen"};
    const render=runInNewContext(code+`\n${name};`,{exports:{},Stack,useTheme:()=>({colors:{background:"background"}}),useReducedMotion:()=>reduced,usePushNotifications:push,Fragment:"Fragment",SignInFrame:"SignInFrame",FindingBanner:"FindingBanner",element:(type:unknown,props:any,...children:any[])=>({type,props,children})});
    // RootStack wraps the Stack in a fragment with the app-wide FindingBanner, AuthLayout in the frame of the second step.
    const root=render();const tree=["Fragment","SignInFrame"].includes(root.type)?root.children.find((child:any)=>child?.props?.screenOptions):root;expect(tree.props.screenOptions).toEqual({headerShown:false,contentStyle:{backgroundColor:"background"},animation:reduced?"none":"fade"});
    const cards=tree.children.filter((child:any)=>child.props.options);
    if(name==="RootStack"){
      expect(cards).toHaveLength(21);expect(push).toHaveBeenCalledOnce();
      for(const card of cards)expect(card.props.options).toEqual({presentation:"card",animation:reduced?"none":"slide_from_right"});
    }else expect(push).not.toHaveBeenCalled();
  });
}
