import type { Company, Draft } from "./api";
import type { RiskSeverity } from "./riskEvents";

const UNKNOWN = Object.freeze({ labelKey: "status.unknown", dotStatus: "cancelled" } as const);
const COMPANY_PRESENTATIONS = {
  ACTIVE: { labelKey: "status.active", dotStatus: "active" },
  PAUSED: { labelKey: "status.paused", dotStatus: "paused" },
  DRAFT: { labelKey: "status.draft", dotStatus: "draft" },
  ARCHIVED: { labelKey: "status.archived", dotStatus: "archived" },
} as const satisfies Record<Company["status"], { labelKey: string; dotStatus: "active" | "paused" | "draft" | "archived" }>;

const DRAFT_PRESENTATIONS = {
  PENDING: { labelKey: "status.pending", dotStatus: "paused" },
  APPROVED: { labelKey: "status.approved", dotStatus: "completed" },
  PUBLISHED: { labelKey: "status.published", dotStatus: "completed" },
  REJECTED: { labelKey: "status.rejected", dotStatus: "failed" },
  ARCHIVED: { labelKey: "status.archived", dotStatus: "archived" },
} as const satisfies Record<Draft["status"], { labelKey: string; dotStatus: "paused" | "completed" | "failed" | "archived" }>;

const SEVERITY_PRESENTATIONS = {
  LOW: { labelKey: "status.low", dotStatus: "low" },
  MEDIUM: { labelKey: "status.medium", dotStatus: "medium" },
  HIGH: { labelKey: "status.high", dotStatus: "high" },
  CRITICAL: { labelKey: "status.critical", dotStatus: "high" },
  UNKNOWN,
} as const satisfies Record<RiskSeverity, { labelKey: string; dotStatus: "low" | "medium" | "high" | "cancelled" }>;

// Exact dashboard action whitelist plus core RiskStopType aliases. These name
// recorded event categories; they do not assert a run's current enforcement state.
const RISK_TYPE_LABELS = {
  "governance.hard_stop": "risks.typeHardStop", hard_stop: "risks.typeHardStop",
  "governance.loop_stop": "risks.typeLoop", loop_stop: "risks.typeLoop",
  "governance.cost_anomaly_stop": "risks.typeCost", cost_anomaly_stop: "risks.typeCost",
  "governance.spam_stop": "risks.typeSpam", spam_stop: "risks.typeSpam",
  "governance.brand_violation_stop": "risks.typeBrand", brand_violation_stop: "risks.typeBrand",
  "run.failed": "risks.typeRunFailed",
  "run.stop": "risks.typeRunStop",
} as const;

const PRIMITIVE_LABELS = {
  ACQUISITION: "primitive.acquisition", SALES: "primitive.sales",
  DELIVERY: "primitive.delivery", CONTENT: "primitive.content",
  OPERATIONS: "primitive.operations", FINANCE: "primitive.finance",
  ANALYTICS: "primitive.analytics", MEMORY: "primitive.memory",
  GOVERNANCE: "primitive.governance",
} as const;

function ownValue<T extends object>(mapping: T, value: unknown): T[keyof T] | undefined {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(mapping, value)
    ? mapping[value as keyof T]
    : undefined;
}

export function getCompanyPresentation(status: unknown) {
  return ownValue(COMPANY_PRESENTATIONS, status) ?? UNKNOWN;
}

export function getDraftPresentation(status: unknown) {
  return ownValue(DRAFT_PRESENTATIONS, status) ?? UNKNOWN;
}

export function getRiskSeverityPresentation(severity: unknown) {
  return ownValue(SEVERITY_PRESENTATIONS, severity) ?? UNKNOWN;
}

export function getRiskTypeLabel(type: unknown) {
  return ownValue(RISK_TYPE_LABELS, type) ?? "risks.typeUnknown";
}

/** Translate only known product categories; future/user labels remain literal text. */
export function getPrimitiveLabel(value: string, translate: (key: string) => string, uppercaseLocale?: string): string {
  const key = ownValue(PRIMITIVE_LABELS, value);
  if (!key) return value;
  const label = translate(key);
  return uppercaseLocale === undefined ? label : label.toLocaleUpperCase(uppercaseLocale);
}
