import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { buttonRow } from "./buttonRow";

vi.mock("react-native", () => ({
  I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() }, Platform: { OS: "ios" },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
import { isOutside, takenBack } from "./outsideAsk";
import { controlTitle } from "./controlWords";
import { setLocale, t } from "./i18n";
import { DECISION_QUEUE_V2 } from "./decisionQueueConfig";
import { decisionConsequences } from "./decisionConsequences";
import { decisionHint } from "./decisionSpeech";
import { contentCut, outsideBills } from "./inboxModel";
import { mediaIdOf } from "./keptMedia";

// MOB-08: pre-decision consequences. Pure model first, then the real ApprovalCard / ConsequencesBlock
// source (same source-level technique as approvalsExpiryRender.test.ts; not React Native mounting).

describe("flag", () => {
  it("DECISION_QUEUE_V2 stays off in the shipped build", () => {
    expect(DECISION_QUEUE_V2).toBe(false);
  });
});

describe("decisionConsequences", () => {
  it("SPEND with a known amount: approve allows the spend, reject cancels", () => {
    expect(decisionConsequences({ type: "SPEND", amountUsd: "12.5" })).toEqual({
      approve: "approvals.consequence.approve.spend",
      reject: "approvals.consequence.reject.cancel",
      amount: { kind: "known", usd: 12.5 },
    });
  });

  it.each([[null], [undefined], [""], ["abc"], [0], ["0"], [-3]])("SPEND amount %p is unknown, never zero", (amountUsd) => {
    expect(decisionConsequences({ type: "SPEND", amountUsd: amountUsd as any })?.amount).toEqual({ kind: "unknown" });
  });

  it("non-spend types carry no amount", () => {
    for (const type of ["EXTERNAL_CONTROL", "HANDOFF", "SANDBOX_ESCAPE"]) {
      expect(decisionConsequences({ type, amountUsd: "99" })?.amount).toBeNull();
    }
  });

  it("EXTERNAL_CONTROL, HANDOFF and SANDBOX_ESCAPE keep their own distinct outcomes", () => {
    expect(decisionConsequences({ type: "EXTERNAL_CONTROL", amountUsd: null })).toMatchObject({
      approve: "approvals.consequence.approve.external", reject: "approvals.consequence.reject.cancel",
    });
    expect(decisionConsequences({ type: "HANDOFF", amountUsd: null })).toMatchObject({
      approve: "approvals.consequence.approve.handoff", reject: "approvals.consequence.reject.handoff",
    });
    expect(decisionConsequences({ type: "SANDBOX_ESCAPE", amountUsd: null })).toMatchObject({
      approve: "approvals.consequence.approve.resume", reject: "approvals.consequence.reject.sandbox",
    });
  });

  it("a payload with no type says unknown for both choices (no guessed outcome)", () => {
    for (const type of [undefined, null, ""]) {
      expect(decisionConsequences({ type: type as any, amountUsd: "5" })).toEqual({
        approve: "approvals.consequence.unknown", reject: "approvals.consequence.unknown", amount: null,
      });
    }
  });

  it("answer (INPUT), open-only (unknown type) and plan/spec cards offer no decision, so no consequences", () => {
    for (const type of ["INPUT", "PLAN", "SPEC", "SOMETHING_NEW"]) {
      expect(decisionConsequences({ type, amountUsd: null })).toBeNull();
    }
  });

  it("every key has its own Turkish text, different from the English one", () => {
    const keys = new Set<string>(["approvals.consequence.ifApprove", "approvals.consequence.ifReject", "approvals.consequence.amount", "approvals.consequence.amountUnknown"]);
    for (const type of ["SPEND", "EXTERNAL_CONTROL", "HANDOFF", "SANDBOX_ESCAPE", undefined]) {
      const c = decisionConsequences({ type, amountUsd: null })!;
      keys.add(c.approve); keys.add(c.reject);
    }
    for (const k of keys) {
      setLocale("en"); const en = t(k);
      setLocale("tr"); const tr = t(k);
      expect(en, k).not.toBe(k);
      expect(tr, k).not.toBe(en);
    }
    setLocale("en");
  });
});

// ── the real card source ──
const repo = new URL("../", import.meta.url);
const compile = (name: string) => {
  const path = name === "ConsequencesBlock" ? "components/ConsequencesBlock.tsx" : "app/(tabs)/approvals.tsx";
  const src = ts.createSourceFile(path, readFileSync(new URL(path, repo), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const decl = src.statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === name);
  if (!decl) throw Error(`Missing declaration: ${name}`);
  return ts.transpileModule(decl.getText(src).replace(/^export /, ""), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, jsxFactory: "element", jsxFragmentFactory: "Fragment",
  } }).outputText.replace(/^"use strict";\s*/, "").trim();
};

type El = { type: unknown; props: Record<string, any>; children: unknown[] };
const element = (type: unknown, props: Record<string, any> | null, ...children: unknown[]): El => ({ type, props: props ?? {}, children });
const all = (v: unknown): El[] => Array.isArray(v) ? v.flatMap(all) : v && typeof v === "object" && "type" in v ? [v as El, ...(v as El).children.flatMap(all)] : [];
const textOf = (n: El): string => n.children.filter((c) => typeof c === "string").join("");
const colors = new Proxy({}, { get: () => "#222222" });

function make(name: string, explicit: Record<string, unknown>) {
  const scope = new Proxy({}, {
    has: (_o, k) => typeof k === "string" && (k in explicit || (!(k in globalThis) && /^[A-Za-z_$][\w$]*$/.test(k))),
    get: (_o, k) => (typeof k === "string" && k in explicit ? explicit[k] : "Stub"),
  });
  return runInNewContext(`(function(scope){ with (scope) { return (${compile(name)}); } })`, { Date, Math, Number, String, Array, Object, JSON, Intl })(scope) as (p: any) => El;
}

const base = { element, useKeptText: () => {}, Fragment: "Fragment", useTheme: () => ({ colors }), useT: () => t, Text: "Text", View: "View", decisionConsequences };

function block(approval: Record<string, unknown>) {
  setLocale("en");
  const Block = make("ConsequencesBlock", base);
  return all(Block({ approval })).filter((n) => n.type === "Text").map(textOf);
}

describe("ConsequencesBlock (real source)", () => {
  it("SPEND with amount: approve and reject lines only (the card's own amount line shows the number once)", () => {
    expect(block({ type: "SPEND", amountUsd: "12.5" })).toEqual([
      "If you approve", "The spend is allowed and the run can continue, unless another approval on it is still waiting.",
      "If you reject", "The waiting run is cancelled.",
    ]);
  });

  it("SPEND without amount says unknown, never $0.00", () => {
    const out = block({ type: "SPEND", amountUsd: null });
    expect(out).toContain("Amount unknown");
    expect(out.join(" ")).not.toContain("$");
  });

  it("missing type says unknown for both choices", () => {
    const out = block({ amountUsd: "5" });
    expect(out.filter((x) => x.startsWith("Unknown:")).length).toBe(2);
    expect(out).not.toContain("Amount");
  });

  it("an answer card renders nothing", () => {
    expect(block({ type: "INPUT", amountUsd: null })).toEqual([]);
  });
});

describe("ApprovalCard gate (real source)", () => {
  const draw = (v2: boolean, props: Record<string, unknown>) => {
    const Card = make("ApprovalCard", {
      ...base, useState: (i: any) => [typeof i === "function" ? i() : i, () => {}], useRef: (i: any) => ({ current: i }), useEffect: () => {},
      Platform: { OS: "ios" }, AccessibilityInfo: {}, DECISION_QUEUE_V2: v2, NO_EXPIRY: { kind: "none" },
      approvalExpiry: () => ({ kind: "none" }), expiryAnnouncement: () => null, expiryLabel: () => null, expiryStage: () => "none",
      askedAgainKey: () => null, waitingLines: () => null, waitingDate: {}, formatDate: () => "", goneKey: () => null, blockedKey: () => "", useOnlyNo: () => null,
      refreshExpiry: (e: unknown) => e, approvalActionLabel: () => "", answerCounter: () => null, ANSWER_MAX_CHARS: 4000,
      approvalAmount: () => null, outsideBills, normalizeApprovalDetails: () => ({}), contentCut, mediaIdOf, isGuessed: () => false, isOutside, takenBack, controlTitle, decisionHint, own: String, asText: String, smallCurrency: String, timeAgo: () => "", radii: {},
      useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }), buttonRow,
      TextInput: "TextInput", Pressable: "Pressable", Button: "Button", Icon: "Icon", ApprovalDetailsBlock: "ApprovalDetailsBlock", ConsequencesBlock: "ConsequencesBlock",
    });
    const approval = { id: "a1", status: "PENDING", type: "SPEND", description: "x", runId: "r1", createdAt: "2026-12-13T11:00:00Z", amountUsd: null, ...(props.approval as object) };
    return all(Card({ disabled: false, showActions: true, kind: "decide", onOpen: () => {}, ...props, approval })).some((n) => n.type === "ConsequencesBlock");
  };

  it("flag off: never drawn", () => {
    expect(draw(false, {})).toBe(false);
  });
  it("flag on: drawn on a pending decide card", () => {
    expect(draw(true, {})).toBe(true);
  });
  it("flag on: not drawn for answer/open cards, history rows, or non-pending rows", () => {
    expect(draw(true, { kind: "answer" })).toBe(false);
    expect(draw(true, { kind: "open" })).toBe(false);
    expect(draw(true, { showActions: false })).toBe(false);
    expect(draw(true, { approval: { status: "APPROVED" } })).toBe(false);
  });
  it("flag on: not drawn once the server says the request expired", () => {
    expect(draw(true, { expiry: { kind: "server-expired" } })).toBe(false);
  });
});
