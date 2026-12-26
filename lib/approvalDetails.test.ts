import { describe, expect, it } from "vitest";
import { escapeTexts, normalizeApprovalDetails, parseApprovalsFlat } from "./inboxModel";

const UNKNOWN = { risk: null, permissions: null, dataTransfer: null, reversible: null };

describe("BRA-UX-MOB-01 normalizeApprovalDetails", () => {
  it("passes a full server payload through", () => {
    const d = normalizeApprovalDetails({
      risk: "high",
      permissions: ["stripe:charge"],
      dataTransfer: ["run → openai / gpt-4o"],
      reversible: false,
    });
    expect(d).toEqual({ risk: "high", permissions: ["stripe:charge"], dataTransfer: ["run → openai / gpt-4o"], reversible: false });
  });

  it.each([undefined, null, 5, "x", [], true])("missing/non-object %p → all unknown", (raw) => {
    expect(normalizeApprovalDetails(raw)).toEqual(UNKNOWN);
  });

  it("unknown risk value, empty lists and non-boolean reversible become null", () => {
    expect(
      normalizeApprovalDetails({ risk: "critical", permissions: [], dataTransfer: [1, "", "  "], reversible: "yes" }),
    ).toEqual(UNKNOWN);
  });

  it("keeps only string items, caps at 10 items and 200 chars", () => {
    const many = Array.from({ length: 14 }, (_, i) => `p${i}`);
    const d = normalizeApprovalDetails({ permissions: [...many, 7, null], dataTransfer: ["x".repeat(500)] });
    expect(d.permissions).toHaveLength(10);
    expect(d.dataTransfer?.[0]).toHaveLength(200);
  });

  it.each([
    ["more than ten items", { permissions: Array.from({ length: 11 }, (_, i) => `p${i}`) }, undefined],
    ["an item over 200 signs", { dataTransfer: ["x".repeat(201)] }, undefined],
    ["an item that is no text beside one that is", { permissions: ["mail", { all: true }] }, true],
  ])("says that something is left out: %s", (_, raw, full) => {
    expect(normalizeApprovalDetails(raw).cut).toBe(true);
    expect(normalizeApprovalDetails(raw, true).cut).toBe(full);
  });

  it("the full card gets every item whole", () => {
    const raw = { permissions: Array.from({ length: 30 }, (_, i) => `p${i}`), dataTransfer: ["x".repeat(500)] };
    expect(normalizeApprovalDetails(raw, true)).toEqual({ ...UNKNOWN, ...raw });
    expect(normalizeApprovalDetails({ permissions: raw.permissions.slice(0, 10), dataTransfer: ["x".repeat(200)] }).cut).toBeUndefined();
  });

  it("what is transferred comes from the fields, not from the server's sentence of one language", () => {
    const data = (dataTransferStructured: unknown) => normalizeApprovalDetails({ dataTransfer: ["the server's sentence"], dataTransferStructured }).dataTransfer;
    expect(data({ kind: "input_fields", tool: "send", fields: ["to", "subject"] })).toEqual(["to", "subject"]);
    expect(data({ kind: "external_control", action: "PAUSE", connectionId: "c", targetId: "7" })).toEqual(["c · 7"]);
    expect(data({ kind: "handoff", provider: "openai", model: "m-1" })).toEqual(["openai / m-1"]);
    expect(data({ kind: "handoff", provider: "openai" })).toEqual(["openai"]);
    for (const s of [undefined, null, [], { kind: "other" }, { kind: "input_fields", fields: [] }, { kind: "external_control", connectionId: 3 }, { kind: "handoff" }]) expect(data(s)).toEqual(["the server's sentence"]);
    expect(normalizeApprovalDetails({ dataTransferStructured: { kind: "input_fields", fields: ["x".repeat(201)] } }).cut).toBe(true);
  });

  it("reads the full target and the agent's words of a sandbox escape only", () => {
    const target = "/srv/a  b/" + "d".repeat(240);
    expect(escapeTexts({ details: { dataTransferStructured: { kind: "sandbox_escape", target } }, additionalText: " why " })).toEqual({ target, agentText: " why " });
    for (const details of [undefined, null, "x", {}, { dataTransferStructured: { kind: "other", target } }, { dataTransferStructured: { kind: "sandbox_escape", target: 5 } }]) {
      expect(escapeTexts({ details, additionalText: null })).toEqual({ target: null, agentText: null });
    }
  });

  it("reversible true/false are kept (not collapsed to null)", () => {
    expect(normalizeApprovalDetails({ reversible: true }).reversible).toBe(true);
    expect(normalizeApprovalDetails({ reversible: false }).reversible).toBe(false);
  });

  it("an old-server approval row (no details) still parses; details read as unknown", () => {
    const page = parseApprovalsFlat([{ id: "a1", runId: "r1", status: "PENDING", description: null, amountUsd: null, createdAt: "t", metadata: {} }], null);
    expect(page.approvals[0].details).toBeUndefined();
    expect(normalizeApprovalDetails(page.approvals[0].details)).toEqual(UNKNOWN);
  });

  it("a new-server approval row keeps details through the parser", () => {
    const page = parseApprovalsFlat(
      [{ id: "a1", runId: "r1", status: "PENDING", description: "d", amountUsd: "1.5", createdAt: "t", metadata: {}, details: { risk: "low", permissions: ["t"], dataTransfer: null, reversible: null } }],
      null,
    );
    expect(normalizeApprovalDetails(page.approvals[0].details).risk).toBe("low");
  });
});
