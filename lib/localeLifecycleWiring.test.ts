import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { describe, expect, it } from "vitest";
import ts from "typescript";

describe("real locale lifecycle wiring", () => {
  it("CompanyDetail uses the activity/status presenter instead of a raw enum fallback", () => {
    const source = readFileSync(new URL("../app/companies/[id].tsx", import.meta.url), "utf8");
    expect(source).toContain('import { getAgentActivity } from "../../lib/agentPresentation"');
    expect(source).toContain("activity={getAgentActivity(agent.currentActivity, agent.status, t)}");
    expect(source).not.toContain("agent.currentActivity ?? agent.status");
    expect(source).toContain('agent.status === "RUNNING" ||');
  });

  it("push lifecycle has a separate locale-only metadata effect, leaving auth registration separate", () => {
    const text = readFileSync(new URL("./usePushNotifications.ts", import.meta.url), "utf8");
    const source = ts.createSourceFile("hook.ts", text, ts.ScriptTarget.Latest, true);
    const effects: ts.CallExpression[] = [];
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && node.expression.getText(source) === "useEffect") effects.push(node);
      ts.forEachChild(node, visit);
    }
    visit(source);
    expect(text).toContain("const locale = useLocale()");
    const localeEffect = effects.find(effect => effect.arguments[1]?.getText(source) === "[locale]");
    expect(localeEffect).toBeDefined();
    expect(localeEffect!.getText(source)).toContain("refreshAndroidChannelLabels()");
    expect(localeEffect!.getText(source)).not.toMatch(/resolvePushToken|syncPushToken|requestPermissions|apiFetch/);
    const authEffect = effects.find(effect => effect.arguments[1]?.getText(source).includes("authToken"));
    expect(authEffect!.getText(source)).toContain("resolvePushTokenForSession({ allowRequest, shouldContinue })");
    expect(authEffect!.getText(source)).toContain("await syncPushToken(token, pushToken)");
    expect(authEffect!.getText(source)).not.toContain("locale");
  });
});
