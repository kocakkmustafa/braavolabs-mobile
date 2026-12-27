import { describe, expect, it } from "vitest";
import { InvalidRiskEventsError, normalizeRiskEvents } from "./riskEvents";

const createdAt = "2026-09-08T08:00:00.000Z";
const raw = { id: "event-1", action: "governance.hard_stop", resource: "run", resourceId: "run-1", details: { reason: "Operator test reason" }, createdAt };
const legacy = { id: "legacy-1", companyId: "company-1", type: "loop_stop", severity: "HIGH", message: "Original server message", createdAt };

describe("risk events wire normalization", () => {
  it.each([
    "governance.hard_stop", "governance.loop_stop", "governance.cost_anomaly_stop",
    "governance.spam_stop", "governance.brand_violation_stop", "run.failed", "run.stop",
  ])("preserves action %s without inferring severity or company identity", (action) => {
    expect(normalizeRiskEvents([{ ...raw, action }])).toEqual([{
      id: raw.id, companyId: null, type: action, severity: "UNKNOWN",
      message: raw.details.reason, createdAt, errorReason: null,
    }]);
  });

  it("hands on the server's code beside the reason, and none for the older shape", () => {
    const errorReason = { code: "MONTH_LIMIT_REACHED", params: {} };
    expect(normalizeRiskEvents([{ ...raw, errorReason }])[0]!.errorReason).toEqual(errorReason);
    expect(normalizeRiskEvents([{ ...legacy, errorReason }])[0]!.errorReason).toBeUndefined();
  });

  it("keeps genuine source writer records without reason, without inventing details", () => {
    expect(normalizeRiskEvents([
      { ...raw, id: "stop", action: "run.stop", details: {} },
      { ...raw, id: "failed", action: "run.failed", details: { totalCost: 1, stepCount: 2 } },
    ]).map(e => [e.type, e.severity, e.message])).toEqual([
      ["run.stop", "UNKNOWN", null], ["run.failed", "UNKNOWN", null],
    ]);
  });

  it("does not read mismatched payload, stopType, or legacy fields as raw wire facts", () => {
    const [result] = normalizeRiskEvents([{
      ...raw, details: { stopType: "loop_stop", severity: "CRITICAL" },
      payload: { reason: "Wrong schema" }, severity: "HIGH", companyId: "invented", type: "fake", message: "Wrong branch",
    }]);
    expect(result).toEqual({ id: raw.id, companyId: null, type: raw.action, severity: "UNKNOWN", message: null, createdAt });
  });

  it.each(["LOW", "MEDIUM", "HIGH", "CRITICAL"])("preserves explicit legacy severity %s and real content", (severity) => {
    expect(normalizeRiskEvents([{ ...legacy, severity }])).toEqual([{ ...legacy, severity }]);
  });

  it.each(["UNKNOWN", "future", "high", null, undefined, 10])("unknown legacy severity %j remains unknown", (severity) => {
    expect(normalizeRiskEvents([{ ...legacy, severity }])[0]!.severity).toBe("UNKNOWN");
  });

  it("keeps a well-formed unknown future action visible", () => {
    expect(normalizeRiskEvents([{ ...raw, action: "future.action" }])[0]!.type).toBe("future.action");
  });

  it("preserves original reason content and makes only missing text nullable", () => {
    const reason = "  Müşteri notu / ملاحظة العميل  ";
    expect(normalizeRiskEvents([{ ...raw, details: { reason } }])[0]!.message).toBe(reason);
    expect(normalizeRiskEvents([{ ...raw, details: { reason: "   " } }])[0]!.message).toBeNull();
  });

  it("accepts a genuinely empty response", () => {
    expect(normalizeRiskEvents([])).toEqual([]);
  });

  it.each([
    null, {}, { events: [] }, "[]", [null], [{}],
    [{ ...raw, id: "" }], [{ ...raw, createdAt: "invalid" }], [{ ...raw, createdAt: null }],
    [{ ...raw, action: "" }], [{ ...raw, action: 3 }], [{ ...raw, details: null }],
    [{ ...raw, details: [] }], [{ ...raw, details: "bad" }], [{ ...legacy, type: "" }],
    [raw, null],
  ])("rejects malformed response %j rather than filtering it into all clear", (value) => {
    expect(() => normalizeRiskEvents(value)).toThrow(InvalidRiskEventsError);
  });
});
