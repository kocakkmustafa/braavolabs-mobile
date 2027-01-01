import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApprovalDetailsBlock } from "../components/ApprovalDetailsBlock";
import { ScrollBox } from "../components/ScrollBox";
import { contentCut, hiddenFields, wholeQuestion } from "./inboxModel";
import { screenHarness } from "./approval-handler-harness";

// What stands on the card on which a whole approval is read. The function bodies are run; this is no device proof.
const hook = vi.hoisted(() => ({ slots: [] as unknown[], at: 0 }));
vi.mock("react", async (real) => ({
  ...(await real<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = hook.at++;
    if (!(i in hook.slots)) hook.slots[i] = initial;
    return [hook.slots[i], (next: unknown) => { hook.slots[i] = next; }];
  },
}));
vi.mock("react-native", () => ({ Text: "Text", View: "View", ScrollView: "ScrollView", useWindowDimensions: () => ({ fontScale: 1 }) }));
vi.mock("./i18n", () => ({ getLocale: () => "en", useT: () => (key: string) => key }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("../components/ExactText", () => ({ ExactText: "ExactText", ExactLine: "ExactLine", own: (text: string) => ({ own: text }) }));

interface Node { type: unknown; props: Record<string, any> }
const all = (node: unknown): Node[] => Array.isArray(node) ? node.flatMap(all)
  : node && typeof node === "object" ? [node as Node, ...all((node as Node).props?.children)] : [];
const says = (node: unknown, key: string) => all(node).some(n => n.type === "Text" && n.props.children === key);
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
beforeEach(() => { hook.slots = []; hook.at = 0; });

describe("the details of an approval", () => {
  const exact = (node: unknown) => all(node).filter(n => n.type === "ExactText").map(n => n.props);
  const escape = {
    details: { risk: "high", dataTransfer: ["path → /srv/a…b (r)"], dataTransferStructured: { kind: "sandbox_escape", target: "/srv/a  b" } },
    additionalText: "I need\nthis",
  };

  it("the full card draws the whole target as a command and the agent's words as they are", () => {
    const block = ApprovalDetailsBlock({ approval: escape, full: true });
    expect(exact(block)).toContainEqual(expect.objectContaining({ text: "/srv/a  b", dir: "ltr", strict: true, line: true }));
    expect(exact(block).find(props => props.text === "I need\nthis")).toBeDefined();
    expect(exact(block).find(props => props.text === "I need\nthis")!.line).toBeUndefined();
    for (const label of ["approvals.details.target", "approvals.details.agentText"]) expect(says(block, label)).toBe(true);
    expect(exact(ApprovalDetailsBlock({ approval: escape }))).toHaveLength(4);
  });

  it("a control: its whole target on every card, and once where the data is the same", () => {
    const control = (targetId: string) => ({ type: "EXTERNAL_CONTROL", description: "PAUSE N8N · c1 · t1 · r1",
      details: { dataTransfer: ["PAUSE → bağlantı c1, hedef t1"], dataTransferStructured: { kind: "external_control", connectionId: "c1", targetId } } });
    for (const full of [false, true]) {
      const same = ApprovalDetailsBlock({ approval: control("t1"), full });
      expect(exact(same).filter(props => props.text === "c1 · t1")).toEqual([expect.objectContaining({ dir: "ltr", strict: true, line: true })]);
      expect(says(same, "approvals.details.dataTransfer")).toBe(false);
      const other = ApprovalDetailsBlock({ approval: control("t2"), full });
      expect(exact(other).map(props => props.text)).toEqual(expect.arrayContaining(["c1 · t1", "c1 · t2"]));
    }
    expect(says(ApprovalDetailsBlock({ approval: { ...control("t1"), type: "SPEND" } }), "approvals.details.target")).toBe(false);
  });

  it("says that a part is missing only where one is", () => {
    const many = { details: { permissions: Array.from({ length: 12 }, (_, i) => `p${i}`) } };
    expect(says(ApprovalDetailsBlock({ approval: many }), "approvals.details.cut")).toBe(true);
    const full = ApprovalDetailsBlock({ approval: many, full: true });
    expect(says(full, "approvals.details.cut")).toBe(false);
    expect(exact(full).some(props => String(props.text).endsWith("p11"))).toBe(true);
    expect(says(ApprovalDetailsBlock({ approval: { details: { permissions: ["a", 7] } }, full: true }), "approvals.details.cut")).toBe(true);
  });
});

describe("what the server keeps to itself", () => {
  const details = (fields: string[], unlistedFields?: number) => ({ dataTransferStructured: { kind: "input_fields", tool: "t", fields }, unlistedFields });
  const artifact = { kind: "email" as const, title: "Hi", body: "Text", source: "action" as const };
  it("names the fields whose values are not on the card", () => {
    const fields = details(["to", "subject", "body", "amount"]);
    expect(hiddenFields({ details: fields, artifact: { ...artifact, shows: ["subject", "body"] } })).toEqual({ names: "to, amount", more: 0 });
    expect(hiddenFields({ details: fields, artifact })).toEqual({ names: "to, amount", more: 0 });
    expect(hiddenFields({ details: fields, artifact: { ...artifact, source: "draft" } })).toEqual({ names: "to, subject, body, amount", more: 0 });
    expect(hiddenFields({ details: details(["subject", "body"]), artifact })).toBeNull();
    expect(hiddenFields({ details: details(["a"], 3), artifact: { ...artifact, shows: ["body"] } })).toEqual({ names: "a", more: 2 });
    // An older server took one of the two and does not say which.
    expect(hiddenFields({ details: details(["body", "content"]), artifact: { ...artifact, title: undefined } })).toEqual({ names: "body, content", more: 0 });
    for (const odd of [null, 7, {}, { dataTransferStructured: { kind: "input_fields", fields: "x" } }]) expect(hiddenFields({ details: odd })).toBeNull();
  });
  it("the full card says so", () => {
    const block = (full: boolean) => all(ApprovalDetailsBlock({ approval: { details: details(["to"], 2) }, full }));
    expect(block(true).findLast(n => n.props?.text === "to")!.props).toMatchObject({ dir: "ltr", line: true });
    for (const key of ["approvals.valuesHidden", "approvals.valuesUnnamed"]) {
      expect(says(block(true), key)).toBe(true);
      expect(says(block(false), key)).toBe(false);
    }
  });
  it("content that an older server cut, or the cut words of an agent, count as cut", () => {
    expect(contentCut({ artifact: { ...artifact, body: "b".repeat(8_000) + "…" } })).toBe(true);
    expect(contentCut({ artifact: { ...artifact, title: "t".repeat(300) + "…" } })).toBe(true);
    expect(contentCut({ artifact: { ...artifact, body: "b".repeat(8_000) + "…", shows: ["body"] } })).toBe(false);
    expect(contentCut({ artifact: { ...artifact, body: "Wait…" } })).toBe(false);
    expect(contentCut({ additionalText: "a".repeat(2_000) + "…" })).toBe(true);
    expect(contentCut({ additionalText: "a".repeat(200) })).toBe(true);
    expect(contentCut({ additionalText: "Because…" })).toBe(false);
  });
  it("a question that the server cut, and an escape without a readable target, count as cut", () => {
    expect(contentCut({ type: "INPUT", descriptionCut: true })).toBe(true);
    expect(contentCut({ type: "INPUT" })).toBe(false);
    const target = (value: unknown) => ({ dataTransferStructured: { kind: "sandbox_escape", target: value } });
    expect(contentCut({ type: "SANDBOX_ESCAPE", details: target("/tmp/x") })).toBe(false);
    for (const details of [undefined, null, {}, target(""), target(7), { dataTransferStructured: { kind: "input_fields", target: "/tmp/x" } }]) {
      expect(contentCut({ type: "SANDBOX_ESCAPE", details })).toBe(true);
      expect(contentCut({ type: "SPEND", details })).toBe(false);
    }
  });
  it("the run page shows the whole question, also from a server that put only its beginning into the description", () => {
    const question = "q".repeat(2_500);
    expect(wholeQuestion({ description: question.slice(0, 2_000), metadata: { question } })).toBe(question);
    expect(wholeQuestion({ description: question })).toBe(question);
    expect(wholeQuestion({ description: "Other", metadata: { question } })).toBe("Other");
    expect(wholeQuestion({ description: null })).toBe("");
  });
});

describe("a text in a box that scrolls", () => {
  const draw = () => { hook.at = 0; return ScrollBox({ maxHeight: 180, children: null }); };
  const box = () => all(draw()).find(n => n.type === "ScrollView")!.props;
  it("says that there is more until its end is on the screen", () => {
    expect(says(draw(), "approvals.scrollMore")).toBe(false);
    box().onContentSizeChange(300, 500);
    box().onLayout({ nativeEvent: { layout: { height: 180 } } });
    expect(says(draw(), "approvals.scrollMore")).toBe(true);
    box().onScroll({ nativeEvent: { contentOffset: { y: 200 } } });
    expect(says(draw(), "approvals.scrollMore")).toBe(true);
    box().onScroll({ nativeEvent: { contentOffset: { y: 320 } } });
    expect(says(draw(), "approvals.scrollMore")).toBe(false);
  });
  it("says nothing about a text that fits", () => {
    box().onContentSizeChange(300, 90);
    box().onLayout({ nativeEvent: { layout: { height: 90 } } });
    expect(says(draw(), "approvals.scrollMore")).toBe(false);
  });
});

describe("the Approvals tab", () => {
  const mount = async (row: Record<string, unknown>) => {
    const h: any = screenHarness(resolve(process.cwd(), "app/(tabs)/approvals.tsx"), "mobile");
    h.row = { ...h.row, type: "SPEND", ...row };
    await h.mount();
    return h;
  };
  const card = (h: any) => { const el = h.card(); return el.type(el.props); };

  it("draws a guessed draft under a sentence that says so, and another artifact without it", async () => {
    const artifact = { kind: "email", title: "Hi", body: "Text" };
    const order = all(card(await mount({ artifact: { ...artifact, guessed: true } }))).map(n => n.props?.children);
    expect(order.indexOf("approvals.artifactGuessed")).toBeGreaterThan(-1);
    expect(order.indexOf("approvals.artifactGuessed")).toBeLessThan(order.indexOf("approvals.artifactKind.email"));
    expect(says(card(await mount({ artifact })), "approvals.artifactGuessed")).toBe(false);
  });

  it("takes the draft of an older server, which only names its source, for a guess", async () => {
    const artifact = { kind: "email", title: "Hi", body: "Text", source: "draft" };
    expect(says(card(await mount({ artifact })), "approvals.artifactGuessed")).toBe(true);
    expect(says(card(await mount({ artifact: { ...artifact, source: "action" } })), "approvals.artifactGuessed")).toBe(false);
  });

  it("offers no yes for content of which only the beginning is here, but keeps the no", async () => {
    const artifact = { kind: "email", title: "Hi", body: "Text", source: "action" };
    const cut = card(await mount({ artifact: { ...artifact, cut: true } }));
    expect(says(cut, "approvals.artifactCut")).toBe(true);
    const buttons = (node: unknown) => all(node).map(n => n.props?.children).filter(c => c === "approvals.approve" || c === "approvals.deny");
    expect(buttons(cut)).toEqual(["approvals.deny"]);
    // A guessed draft is not the content of the approval, so its length decides nothing.
    for (const whole of [artifact, { ...artifact, source: "draft", cut: true }]) {
      const drawn = card(await mount({ artifact: whole }));
      expect(says(drawn, "approvals.artifactCut")).toBe(false);
      expect(buttons(drawn)).toEqual(["approvals.approve", "approvals.deny"]);
    }
  });

  it("offers no answer field for a question that is cut, and its no is asked for by name", async () => {
    const h = await mount({ type: "INPUT", description: "Which one", descriptionCut: true });
    const drawn = all(card(h));
    expect(drawn.some(n => n.type === "TextInput")).toBe(false);
    expect(drawn.map(n => n.props?.children).filter(c => typeof c === "string" && /^(approvals|runDetail)\./.test(c))).toEqual(expect.arrayContaining(["approvals.artifactCut", "approvals.deny"]));
    expect(says(card(h), "runDetail.sendAnswer")).toBe(false);
    h.card().props.onDecide("REJECTED");
    expect(h.alerts.at(-1)[1]).toContain("Which one");
    expect((await mount({ type: "INPUT" })).card().props.onDecide).toBeUndefined();
  });

  it("sends the no of a question that is cut, and never an answer or a yes to what is cut", async () => {
    const sent = async (h: any) => {
      h.calls.length = 0;
      h.alerts.at(-1)[2].at(-1).onPress();
      await tick();
      return h.calls.filter((c: any[]) => c[0] === "post").map((c: any[]) => c.slice(3, 5));
    };
    const question = await mount({ type: "INPUT", description: "Which one", descriptionCut: true });
    question.card().props.onDecide("REJECTED");
    expect(await sent(question)).toEqual([["REJECTED", undefined]]);
    const mail = await mount({ artifact: { kind: "email", title: "Hi", body: "Text", source: "action", cut: true } });
    mail.card().props.onDecide("APPROVED");
    expect(await sent(mail)).toEqual([]);
  });

  it("says that the contact or the sequence changed, in its own words, and offers no yes", async () => {
    const artifact = { kind: "email", title: "s → Lead", body: "asked for news", source: "action", shows: ["contactName"], changed: true };
    const drawn = card(await mount({ artifact: { ...artifact, cut: true } }));
    expect(says(drawn, "approvals.artifactChanged")).toBe(true);
    expect(says(drawn, "approvals.artifactCut")).toBe(false);
    expect(all(drawn).some(n => n.props?.children === "approvals.approve")).toBe(false);
    expect(contentCut({ artifact } as never)).toBe(true);
  });

  it("asks for the yes and the no with the name of the action", async () => {
    const h = await mount({ description: "Pay​ 5" });
    for (const [decision, title, body] of [["APPROVED", "approvals.approveTitle", "approvals.approveBody"], ["REJECTED", "approvals.rejectTitle", "approvals.rejectBody"]]) {
      h.card().props.onDecide(decision);
      expect(h.alerts.at(-1).slice(0, 2)).toEqual([title, `${body}\n\nPay[U+200B] 5`]);
    }
  });

  it.each([["HANDOFF", "handoff"], ["SANDBOX_ESCAPE", "sandbox"], ["SITE_PERMISSION", "site"]])(
    "does not say before a no that the work stops where it does not (%s)", async (type, key) => {
      const h = await mount({ type, description: "Pay" });
      h.card().props.onDecide("REJECTED");
      // A site question is named by the app's own title, not by the server's words.
      const named = type === "SITE_PERMISSION" ? "approvals.siteTitle" : "Pay";
      expect(h.alerts.at(-1)[1]).toBe(`approvals.consequence.reject.${key}\n\n${named}`);
    });
});

describe("approving a draft", () => {
  const draft = { id: "d1", status: "PENDING", type: "BLOG_POST", title: "T", channel: null, content: { body: "x" }, createdAt: "2026-12-01T00:00:00Z" };
  const decide = async (row: Record<string, unknown>, answer: (h: any) => unknown) => {
    const h: any = screenHarness(resolve(process.cwd(), "app/drafts/index.tsx"), "mobile");
    let reads = 0;
    h.api.listCompanies = async () => [{ id: "c1", name: "C", status: "ACTIVE" }];
    h.api.listDrafts = async () => { reads++; return [{ ...draft, ...row }]; };
    h.api.approveDraft = async (...args: unknown[]) => { h.calls.push(["approve", ...args]); return answer(h); };
    for (let i = 0; i < 4; i++) { h.render(); await tick(); }
    const before = reads;
    await h.find((n: any) => n.props?.draft?.id === "d1").props.onDecide(false);
    return { h, reads: reads - before, sent: h.calls.filter((c: any[]) => c[0] === "approve").map((c: any[]) => c.slice(2)) };
  };

  it("names the version that was read, and nothing when the server gave none", async () => {
    const at = "2026-12-02T00:00:00.123Z";
    expect((await decide({ updatedAt: at }, () => ({ status: "APPROVED" }))).sent).toEqual([["d1", false, undefined, at]]);
    expect((await decide({}, () => ({ status: "APPROVED" }))).sent).toEqual([["d1", false, undefined, undefined]]);
  });

  it("says that the draft changed and reads it again; another refusal keeps its own words", async () => {
    const changed = await decide({}, (h) => { throw new h.ApiError(409, "x", "DRAFT_CHANGED"); });
    expect(changed.h.alerts).toEqual([["common.error", "drafts.changed"]]);
    expect(changed.reads).toBe(1);
    const other = await decide({}, (h) => { throw new h.ApiError(409, "decided"); });
    expect(other.h.alerts).toEqual([["common.error", "decided"]]);
    expect(other.reads).toBe(1);
  });

  it("stays in the workspace that was chosen while the answer was on its way", async () => {
    for (const fails of [false, true]) {
      const { h, reads } = await decide({ companyId: "c1" }, (screen) => {
        screen.find((n: any) => n.props?.renderLabel).props.onChange("c2");
        if (fails) throw new screen.ApiError(409, "decided");
        return { status: "APPROVED" };
      });
      expect(reads).toBe(0);
      expect(h.alerts).toHaveLength(fails ? 1 : 0);
    }
  });
});

it("a command from the computer is drawn with every space marked", () => {
  const source = readFileSync(resolve(process.cwd(), "app/companion/[id].tsx"), "utf8");
  expect(source).toMatch(/<ExactText\s+strict\s+text=\{sealedText === undefined \? event\.dialogText/);
});
