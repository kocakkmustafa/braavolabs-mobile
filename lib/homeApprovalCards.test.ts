import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { screenHarness } from "./approval-handler-harness";

// BRA-312: the home "Waiting for you" cards must follow the same pure model as the Approvals tab
// (lib/decisionQueue.ts approvalCardKind). Before, every card was Approve / Deny: a question (INPUT)
// could be "approved" with no answer, and an unknown type could be decided blind.
// Like approvalsQueueCard.test.ts these run the ApprovalCard function body and read the controls it draws.
const walk = (node: any, fn: (n: any) => boolean): any => {
  if (!node) return;
  if (Array.isArray(node)) { for (const c of node) { const f = walk(c, fn); if (f) return f; } return; }
  if (typeof node !== "object") return;
  if (fn(node)) return node;
  return walk(node.props?.children, fn);
};
const nodes = (node: any, out: any[] = []): any[] => {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) { node.forEach((n) => nodes(n, out)); return out; }
  out.push(node);
  nodes(node.props?.children, out);
  return out;
};
const text = (n: any): string => (typeof n.props?.children === "string" ? n.props.children : "");
const tick = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

const escape = (target?: string) => ({ dataTransferStructured: { kind: "sandbox_escape", ...(target ? { target } : {}) } });
async function mountWith(type: string | undefined, details?: object) {
  const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
  h.row = { ...h.row, type, description: "Which region should I deploy to?", ...(details ? { details: { ...h.row.details, ...details } } : {}) };
  await h.mount();
  return h;
}
const cardEl = (h: any) => { h.render(); return walk(h.tree, (n) => n.props?.approval?.id === h.row.id); };
/** Run the card function once and return the Button elements it draws, by label. */
function buttons(h: any): Record<string, any> {
  const el = cardEl(h);
  const out: Record<string, any> = {};
  for (const n of nodes(el.type(el.props))) if (typeof n.type === "function" && text(n)) out[text(n)] = n;
  return out;
}
const labels = (h: any) => Object.keys(buttons(h));

describe("home waiting card: decide types keep Approve / Deny exactly", () => {
  it.each(["SPEND", "HANDOFF", "EXTERNAL_CONTROL", undefined])("%s", async (type) => {
    const h = await mountWith(type);
    expect(labels(h).sort()).toEqual(["approvals.approve", "dashboard.deny"]);
  });

  // This card draws no target: a readable one is read, and approved, on the full card (approvalsQueueCard.test.ts).
  it.each([["readable", escape("/tmp/x")], ["missing", escape()], ["empty", escape("")]])("a sandbox escape, target %s: Deny, and the way to the full card", async (_name, details) => {
    const h = await mountWith("SANDBOX_ESCAPE", details);
    expect(labels(h).sort()).toEqual(["approvals.openDetails", "dashboard.deny"]);
  });

  it("Approve still asks for confirmation and then sends APPROVED without a note", async () => {
    const h = await mountWith("SPEND");
    buttons(h)["approvals.approve"].props.onPress();
    expect(h.alerts.at(-1)[0]).toBe("dashboard.confirmApproveTitle");
    await h.alerts.at(-1)[2].find((b: any) => b.style !== "cancel").onPress();
    await tick();
    expect(h.calls.filter((c: any[]) => c[0] === "post").map((c: any[]) => c.slice(2, 5))).toEqual([["synthetic-approval", "APPROVED", undefined]]);
  });
});

describe("home waiting card: a control of an outside automation", () => {
  const draw = async (description: string, details: unknown = {}) => {
    const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
    h.row = { ...h.row, type: "EXTERNAL_CONTROL", description, details };
    await h.mount();
    return h;
  };
  it("is asked in words, and the dialog names the target", async () => {
    const h = await draw("PAUSE N8N · c1 · t1 · r1");
    const said = JSON.stringify(cardEl(h).type(cardEl(h).props));
    expect(said).toContain("approvals.control.PAUSE · n8n");
    expect(said).not.toMatch(/"(text|accessibilityLabel|children)":"[^"]*PAUSE N8N/);
    buttons(h)["approvals.approve"].props.onPress();
    expect(h.alerts.at(-1)[1]).toBe("dashboard.confirmApproveBody\n\napprovals.control.PAUSE · n8n\n\u2068c1 · t1\u2069");
  });
  it("a target too long for this card is read on the full card first", async () => {
    expect(labels(await draw(`PAUSE N8N · c1 · ${"t".repeat(3000)} · r1`)).sort()).toEqual(["approvals.openDetails", "dashboard.deny"]);
  });
  it("without details the title carries the target", async () => {
    const h = await draw("TRIGGER MAKE webhook abc", null);
    expect(JSON.stringify(cardEl(h).type(cardEl(h).props))).toContain("approvals.control.TRIGGER_WEBHOOK · Make · abc");
  });
});

describe("home waiting card: input values the server keeps to itself", () => {
  it("are read about on the full card before the yes", async () => {
    const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
    h.row = { ...h.row, type: "SPEND", description: "Pay", details: { dataTransferStructured: { kind: "input_fields", tool: "ad_spend", fields: ["budget"] } } };
    await h.mount();
    expect(labels(h).sort()).toEqual(["approvals.openDetails", "dashboard.deny"]);
  });
});

describe("home waiting card: a question (INPUT) is answered, never approved", () => {
  it("draws one Answer button; no Approve, no Deny", async () => {
    const h = await mountWith("INPUT");
    expect(labels(h)).toEqual(["approvals.answerQuestion"]);
  });

  it("Answer opens the run (where the answer is typed) and sends nothing", async () => {
    const h = await mountWith("INPUT");
    h.calls = [];
    buttons(h)["approvals.answerQuestion"].props.onPress();
    await tick();
    expect(h.calls).toContainEqual(["push", "/runs/synthetic-run"]);
    expect(h.postCount()).toBe(0);
    expect(h.alerts).toEqual([]);
  });

  it("the screen hands the card no way to decide a question", async () => {
    const h = await mountWith("INPUT");
    const el = cardEl(h);
    expect(el.props.onApprove).toBeUndefined();
    expect(el.props.onDeny).toBeUndefined();
  });
});

describe("home waiting card: an unknown type only opens the detail", () => {
  it.each(["FUTURE_KIND", "input", " INPUT"])("%j", async (type) => {
    const h = await mountWith(type);
    expect(labels(h)).toEqual(["approvals.openDetails"]);
    h.calls = [];
    buttons(h)["approvals.openDetails"].props.onPress();
    await tick();
    expect(h.calls).toContainEqual(["push", "/runs/synthetic-run"]);
    expect(h.postCount()).toBe(0);
    const el = cardEl(h);
    expect(el.props.onApprove).toBeUndefined();
    expect(el.props.onDeny).toBeUndefined();
  });
});

describe("home waiting card: expired approval (BRA-322)", () => {
  async function mountExpired(v2: boolean, row: Record<string, unknown>) {
    const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
    h.decisionQueueV2 = v2;
    h.row = { ...h.row, type: "SPEND", ...row };
    await h.mount();
    return h;
  }
  it.each([true, false])("server EXPIRED (flag %s): only Open, expired label, no way to decide", async (v2) => {
    const h = await mountExpired(v2, { status: "EXPIRED" });
    expect(labels(h)).toEqual(["approvals.openDetails"]);
    const el = cardEl(h);
    expect(el.props.onApprove).toBeUndefined();
    expect(nodes(el.type(el.props)).some((n) => text(n) === "approvals.expired")).toBe(true);
  });

  it("clock-expired, flag on: Approve / Deny stay and a 'probably expired' note shows", async () => {
    const h = await mountExpired(true, { expiresAt: "2000-01-01T00:00:00Z" });
    expect(labels(h).sort()).toEqual(["approvals.approve", "dashboard.deny"]);
    const el = cardEl(h);
    expect(typeof el.props.onApprove).toBe("function");
    const drawn = nodes(el.type(el.props));
    expect(drawn.some((n) => text(n) === "approvals.expiredProbably")).toBe(true);
    expect(drawn.some((n) => text(n) === "approvals.expired")).toBe(false);
  });

  it("clock-expired, flag off: no note at all (flag-off card is unchanged)", async () => {
    const h = await mountExpired(false, { expiresAt: "2000-01-01T00:00:00Z" });
    const el = cardEl(h);
    expect(nodes(el.type(el.props)).some((n) => text(n).startsWith("approvals.expired"))).toBe(false);
  });

  it("flag on: a 409 'Approval expired' closes the card for good (Open only, 'expired' note)", async () => {
    const h = await mountExpired(true, { expiresAt: "2099-01-01T00:00:00Z" });
    h.reject = { status: 409, message: "Approval expired" };
    h.realErrorMessage = true;
    buttons(h)["approvals.approve"].props.onPress();
    await h.alerts.at(-1)[2].find((b: any) => b.style !== "cancel").onPress();
    await tick();
    h.render();
    expect(labels(h)).toEqual(["approvals.openDetails"]);
    const el = cardEl(h);
    expect(nodes(el.type(el.props)).some((n) => text(n) === "approvals.expired")).toBe(true);
  });

  it("flag on: the 15 s poll that still lists the card as PENDING does not reopen it", async () => {
    const h = await mountExpired(true, { expiresAt: "2099-01-01T00:00:00Z" });
    h.reject = { status: 409, message: "Approval expired" };
    h.realErrorMessage = true;
    buttons(h)["approvals.approve"].props.onPress();
    await h.alerts.at(-1)[2].find((b: any) => b.style !== "cancel").onPress();
    await tick();
    await h.polls[0]();
    h.render();
    expect(labels(h)).toEqual(["approvals.openDetails"]);
    expect(h.row.status).toBe("PENDING");
  });

  it("flag off: a 409 'Approval expired' retires the stale card", async () => {
    const h = await mountExpired(false, { expiresAt: "2099-01-01T00:00:00Z" });
    h.reject = { status: 409, message: "Approval expired" };
    h.realErrorMessage = true;
    buttons(h)["approvals.approve"].props.onPress();
    await h.alerts.at(-1)[2].find((b: any) => b.style !== "cancel").onPress();
    await tick();
    h.render();
    expect(h.card()).toBeUndefined();
  });

  it("clock-expired, flag off: Approve / Deny stay (the server has the last word)", async () => {
    const h = await mountExpired(false, { expiresAt: "2000-01-01T00:00:00Z" });
    expect(labels(h).sort()).toEqual(["approvals.approve", "dashboard.deny"]);
  });

  it.each([
    [{ status: 409, message: "Approval expired" }, "approvals.err.expired"],
    [{ status: 409, message: "Approval already decided" }, "approvals.err.decided"],
    [{ status: 409, message: "Something new" }, "The server refused this."],
    [{ status: 500, message: "Boom" }, "common.serverError"],
  ])("a failed Approve %j shows %s with the flag off", async (reject, shown) => {
    const h = await mountExpired(false, {});
    h.reject = reject;
    h.realErrorMessage = true;
    buttons(h)["approvals.approve"].props.onPress();
    await h.alerts.at(-1)[2].find((b: any) => b.style !== "cancel").onPress();
    await tick();
    expect(h.alerts.at(-1)[0]).toBe("common.error");
    expect(h.alerts.at(-1)[1]).toBe(shown);
  });
});

// BRA-320: the screen draws at most 3 cards, live first and server-EXPIRED last, whatever the flag says about the clock.
describe("home waiting list on screen (BRA-320)", () => {
  const base = { createdAt: "2026-10-06T00:00:00Z", runId: "synthetic-run" };
  const rows = [
    { ...base, id: "e1", type: "SPEND", status: "EXPIRED" },
    { ...base, id: "u", type: "FUTURE_KIND", status: "PENDING" },
    { ...base, id: "c", type: "SPEND", status: "PENDING", expiresAt: "2000-01-01T00:00:00Z" },
    { ...base, id: "d1", type: "SPEND", status: "PENDING" },
    { ...base, id: "q", type: "INPUT", status: "PENDING" },
  ];
  async function mountList(v2: boolean, list: any[]) {
    const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
    h.decisionQueueV2 = v2;
    h.approvalList = list;
    await h.mount();
    return h;
  }
  const cards = (h: any) => { h.render(); return nodes(h.tree).filter((n) => n.props?.approval); };

  it("flag off: 3 cards; live (clock-expired stays live) before unknown, server-EXPIRED cut", async () => {
    const h = await mountList(false, rows);
    expect(cards(h).map((n) => n.props.approval.id)).toEqual(["c", "d1", "q"]);
  });

  it("flag on: the clock-expired card keeps its place too (the phone clock closes nothing) and carries a warning note", async () => {
    const h = await mountList(true, rows);
    expect(cards(h).map((n) => n.props.approval.id)).toEqual(["c", "d1", "q"]);
    expect(cards(h)[0].props.expiryKey).toBe("approvals.expiredProbably");
    expect(cards(h)[1].props.expiryKey).toBeNull();
  });

  it("server-EXPIRED cards are drawn last and open-only, in either flag state", async () => {
    for (const v2 of [false, true]) {
      const h = await mountList(v2, [rows[0], rows[3], { ...rows[0], id: "e2", type: "INPUT" }]);
      const list = cards(h);
      expect(list.map((n) => n.props.approval.id)).toEqual(["d1", "e1", "e2"]);
      expect(list.map((n) => n.props.expiryKey)).toEqual([null, "approvals.expired", "approvals.expired"]);
      expect(list.map((n) => n.props.kind)).toEqual(["decide", "open", "open"]);
    }
  });
});

describe("home waiting card: buttons name their approval, deny confirms first (BRA-320)", () => {
  it("Approve / Deny / Answer carry accessibilityLabel 'action: title'", async () => {
    const h = await mountWith("SPEND");
    const b = buttons(h);
    expect(b["approvals.approve"].props.accessibilityLabel).toBe("approvals.approve: Which region should I deploy to?");
    expect(b["dashboard.deny"].props.accessibilityLabel).toBe("dashboard.deny: Which region should I deploy to?");
    const q = await mountWith("INPUT");
    expect(buttons(q)["approvals.answerQuestion"].props.accessibilityLabel).toBe("approvals.answerQuestion: Which region should I deploy to?");
  });

  it("Deny opens the confirm dialog first, and only its confirm sends REJECTED with the card's id", async () => {
    const h = await mountWith("SPEND");
    buttons(h)["dashboard.deny"].props.onPress();
    expect(h.alerts.at(-1)[0]).toBe("dashboard.confirmDenyTitle");
    expect(h.postCount()).toBe(0);
    await h.alerts.at(-1)[2].find((b: any) => b.style !== "cancel").onPress();
    await tick();
    expect(h.calls.filter((c: any[]) => c[0] === "post").map((c: any[]) => c.slice(2, 5))).toEqual([["synthetic-approval", "REJECTED", undefined]]);
  });
});

describe("home waiting card: Approve only for what the card draws in full", () => {
  async function mountRow(row: Record<string, unknown>) {
    const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
    h.row = { ...h.row, type: "SPEND", ...row };
    await h.mount();
    return h;
  }
  const drawn = (h: any) => { const el = cardEl(h); return nodes(el.type(el.props)); };
  /** The texts the card hands to ExactText. */
  const exact = (h: any) => drawn(h).filter((n) => typeof n.props.text === "string").map((n) => n.props.text);

  it("an ordinary short approval is drawn whole and approved from the card, sent as it was", async () => {
    const description = "Send 3 e-mails\nto last week's list";
    const h = await mountRow({ description, details: undefined, run: { pipeline: { company: { name: "Acme" } } } });
    expect(exact(h)).toEqual([description, "Acme"]);
    expect(drawn(h).filter((n) => n.props.text).every((n) => n.props.numberOfLines === undefined)).toBe(true);
    expect(labels(h).sort()).toEqual(["approvals.approve", "dashboard.deny"]);
    buttons(h)["approvals.approve"].props.onPress();
    await h.alerts.at(-1)[2].find((b: any) => b.style !== "cancel").onPress();
    await tick();
    expect(h.calls.filter((c: any[]) => c[0] === "post").map((c: any[]) => c.slice(2, 5))).toEqual([["synthetic-approval", "APPROVED", undefined]]);
  });

  it("the words of a control are the app's own, only its target is a foreign text", async () => {
    const control = { type: "EXTERNAL_CONTROL", description: "PAUSE N8N · Shop · Weekly export · run-9" };
    const parts = (h: any) => drawn(h).filter((n) => Array.isArray(n.props.parts)).map((n) => n.props.parts);
    const whole = await mountRow({ ...control, details: { risk: "low" }, run: { pipeline: { company: { name: "Acme" } } } });
    expect(parts(whole)).toEqual([[{ own: "approvals.control.PAUSE · n8n" }]]);
    expect(exact(whole)).toEqual(["Acme"]);
    const bare = await mountRow({ ...control, details: undefined, run: undefined });
    expect(parts(bare)).toEqual([[{ own: "approvals.control.PAUSE · n8n · " }, "Shop · Weekly export"]]);
    expect(exact(bare)).toEqual([]);
  });

  it("draws the details the approval names, so they do not stand in the way", async () => {
    const h = await mountRow({ details: { risk: "high", permissions: ["mail.send"] } });
    expect(drawn(h).some((n) => n.props.approval?.details?.risk === "high")).toBe(true);
    expect(labels(h).sort()).toEqual(["approvals.approve", "dashboard.deny"]);
  });

  it.each([
    ["an artifact", { artifact: { type: "email", title: "Hi", body: "Text" } }],
    ["a long text", { description: `${"word ".repeat(200)}END` }],
    ["many lines", { description: `${"a\n".repeat(20)}END` }],
    ["a sandbox escape with its full target", { details: { dataTransferStructured: { kind: "sandbox_escape", target: "/srv/END" } } }],
    ["a sandbox escape with the agent's words", { additionalText: "because END" }],
    ["details of which a part is not drawn", { details: { risk: "low", permissions: Array.from({ length: 11 }, (_, i) => `p${i}`) } }],
  ])("%s: only the full card and Deny", async (_, row) => {
    const h = await mountRow(row);
    expect(labels(h).sort()).toEqual(["approvals.openDetails", "dashboard.deny"]);
    expect(drawn(h).some((n) => text(n) === "approvals.readAll")).toBe(true);
    expect(exact(h).join("")).not.toContain("END");
    h.calls = [];
    buttons(h)["approvals.openDetails"].props.onPress();
    await tick();
    expect(h.calls).toContainEqual(["push", "/(tabs)/approvals"]);
    expect(h.postCount()).toBe(0);
    buttons(h)["dashboard.deny"].props.onPress();
    expect(h.alerts.at(-1)[0]).toBe("dashboard.confirmDenyTitle");
  });

  it("a computer click: the full card and Deny, and it does not promise an approval there", async () => {
    const h = await mountRow({ metadata: { toolName: "computer.click.v1" } });
    expect(labels(h).sort()).toEqual(["approvals.openDetails", "dashboard.deny"]);
    expect(drawn(h).some((n) => text(n) === "approvals.clickOnly")).toBe(true);
    h.calls = [];
    buttons(h)["approvals.openDetails"].props.onPress();
    expect(h.calls).toContainEqual(["push", "/(tabs)/approvals"]);
    expect(h.postCount()).toBe(0);
  });

  const review = "p16_00000000-0000-4000-8000-000000000001";
  async function mountSigned(build: boolean, paired: boolean) {
    const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
    h.pushDetail = build;
    h.phonePaired = paired;
    h.row = { ...h.row, id: review, type: "SPEND" };
    await h.mount();
    return h;
  }
  it("a signed review opens where it is signed, with no Deny the server would refuse", async () => {
    const h = await mountSigned(true, true);
    expect(labels(h)).toEqual(["approvals.openDetails"]);
    expect(drawn(h).some((n) => text(n) === "approvals.signedOpen")).toBe(true);
    h.calls = [];
    buttons(h)["approvals.openDetails"].props.onPress();
    expect(h.calls).toEqual([["tap", review, "synthetic-user"], ["push", { pathname: "/approval/[id]", params: { id: review, tap: "synthetic-tap" } }]]);
    expect(h.postCount()).toBe(0);
  });

  it.each([[true, false], [false, true]])("a signed review this phone cannot open (build %s, paired %s) says where it is decided", async (build, paired) => {
    const h = await mountSigned(build, paired);
    expect(labels(h)).toEqual([]);
    expect(drawn(h).some((n) => text(n) === "approvals.signedElsewhere")).toBe(true);
  });

  it("a description that is no text does not break the screen and is shown as it came", async () => {
    const h = await mountRow({ description: { act: "pay" }, details: undefined, run: { pipeline: { company: { name: 7 } } } });
    expect(exact(h)).toEqual(["{\"act\":\"pay\"}", "7"]);
  });

  it("the dialogs name the action, short, with its unseen characters", async () => {
    const h = await mountRow({ description: `Pay​ 5\n${"x".repeat(300)}` });
    for (const [button, body] of [["approvals.approve", "dashboard.confirmApproveBody"], ["dashboard.deny", "dashboard.confirmDenyBody"]] as const) {
      buttons(h)[button].props.onPress();
      const said: string = h.alerts.at(-1)[1];
      expect(said.startsWith(`${body}\n\nPay[U+200B] 5 ↵ xxx`)).toBe(true);
      expect(said.endsWith("x…")).toBe(true);
      expect(said.length).toBeLessThan(200);
    }
  });

  it.each([["HANDOFF", "handoff"], ["SANDBOX_ESCAPE", "sandbox"]])("the question before a no does not say the work stops (%s)", async (type, key) => {
    const h = await mountRow({ type, description: "Pay" });
    buttons(h)["dashboard.deny"].props.onPress();
    expect(h.alerts.at(-1)[1]).toBe(`approvals.consequence.reject.${key}\n\nPay`);
  });

  it("names a character that shows nothing in the button label too", async () => {
    const h = await mountRow({ description: "Pay​ 5" });
    expect(buttons(h)["approvals.approve"].props.accessibilityLabel).toContain("exact.sign");
    expect(buttons(h)["approvals.approve"].props.accessibilityLabel).not.toContain("​");
  });
});
