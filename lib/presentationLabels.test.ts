import { describe, expect, it } from "vitest";
import { getDraftPresentation, getRiskSeverityPresentation, getRiskTypeLabel } from "./presentationLabels";

describe("truthful presentation labels", () => {
  it.each([
    ["PENDING", "status.pending", "paused"],
    ["APPROVED", "status.approved", "completed"],
    ["PUBLISHED", "status.published", "completed"],
    ["REJECTED", "status.rejected", "failed"],
    ["ARCHIVED", "status.archived", "archived"],
  ])("draft %s has its own translated label and semantic dot", (status, labelKey, dotStatus) => {
    expect(getDraftPresentation(status)).toEqual({ labelKey, dotStatus });
  });

  it.each([
    ["LOW", "status.low", "low"],
    ["MEDIUM", "status.medium", "medium"],
    ["HIGH", "status.high", "high"],
    ["CRITICAL", "status.critical", "high"],
  ])("severity %s says severity, never a stop category", (severity, labelKey, dotStatus) => {
    expect(getRiskSeverityPresentation(severity)).toEqual({ labelKey, dotStatus });
  });

  it.each([
    ["governance.hard_stop", "risks.typeHardStop"], ["hard_stop", "risks.typeHardStop"],
    ["governance.loop_stop", "risks.typeLoop"], ["loop_stop", "risks.typeLoop"],
    ["governance.cost_anomaly_stop", "risks.typeCost"], ["cost_anomaly_stop", "risks.typeCost"],
    ["governance.spam_stop", "risks.typeSpam"], ["spam_stop", "risks.typeSpam"],
    ["governance.brand_violation_stop", "risks.typeBrand"], ["brand_violation_stop", "risks.typeBrand"],
    ["run.failed", "risks.typeRunFailed"], ["run.stop", "risks.typeRunStop"],
  ])("known backend type %s has a localized event-category label", (type, key) => {
    expect(getRiskTypeLabel(type)).toBe(key);
  });

  it.each(["UNKNOWN", "future", "__proto__", "constructor", "toString", "", null, undefined, 4, {}])(
    "unrecognized value %j stays neutral and is not displayed as raw data", (value) => {
      expect(getDraftPresentation(value)).toEqual({ labelKey: "status.unknown", dotStatus: "cancelled" });
      expect(getRiskSeverityPresentation(value)).toEqual({ labelKey: "status.unknown", dotStatus: "cancelled" });
      expect(getRiskTypeLabel(value)).toBe("risks.typeUnknown");
    },
  );
});
