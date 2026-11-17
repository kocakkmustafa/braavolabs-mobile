import { describe, expect, it } from "vitest";
import { normalizeApprovalDetails, parseApprovalsFlat } from "./inboxModel";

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
