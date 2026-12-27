/** Presentation-only adapter for GET /dashboard/risk-events.
 * The server returns ActivityLog rows, not inferred severity or enforcement state.
 */
export type RiskSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "UNKNOWN";

export interface RiskEvent {
  id: string;
  companyId: string | null;
  type: string;
  severity: RiskSeverity;
  message: string | null;
  /** Set when `message` is why a run was stopped; null = the server gave no code for it. See lib/refusal.ts. */
  errorReason?: unknown;
  createdAt: string;
}

/** Fields actually supplied by the dashboard ActivityLog endpoint. */
export interface RiskActivityLogWire {
  id: string;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export class InvalidRiskEventsError extends Error {
  constructor() {
    super("Invalid risk events response");
    this.name = "InvalidRiskEventsError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonemptyText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function explicitSeverity(value: unknown): RiskSeverity {
  return value === "LOW" || value === "MEDIUM" || value === "HIGH" || value === "CRITICAL"
    ? value
    : "UNKNOWN";
}

export function normalizeRiskEvents(value: unknown): RiskEvent[] {
  if (!Array.isArray(value)) throw new InvalidRiskEventsError();
  // Reject an invalid collection instead of dropping rows into a false empty state.
  return value.map((row: unknown) => {
    if (!isRecord(row) || !nonemptyText(row.id) || !nonemptyText(row.createdAt) || !Number.isFinite(Date.parse(row.createdAt))) {
      throw new InvalidRiskEventsError();
    }

    if (Object.prototype.hasOwnProperty.call(row, "action")) {
      if (!nonemptyText(row.action) || !isRecord(row.details)) throw new InvalidRiskEventsError();
      const wire: RiskActivityLogWire = { id: row.id, action: row.action, details: row.details, createdAt: row.createdAt };
      return {
        id: wire.id,
        companyId: null, // resourceId is a RUN id; this response has no company id.
        type: wire.action,
        severity: "UNKNOWN", // None of the current ActivityLog writers supplies severity.
        message: nonemptyText(wire.details.reason) ? wire.details.reason : null,
        createdAt: wire.createdAt,
        errorReason: nonemptyText(wire.details.reason) ? row.errorReason ?? null : undefined,
      };
    }

    // Compatibility with the previous canonical RiskEvent shape and local mocks.
    if (!nonemptyText(row.type)) throw new InvalidRiskEventsError();
    return {
      id: row.id,
      companyId: nonemptyText(row.companyId) ? row.companyId : null,
      type: row.type,
      severity: explicitSeverity(row.severity),
      message: nonemptyText(row.message) ? row.message : null,
      createdAt: row.createdAt,
    };
  });
}
