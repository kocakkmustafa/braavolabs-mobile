import { describe, expect, it } from "vitest";
import { readSpendStop, spendStopOffers } from "./spendStop";

const stop = (o: object = {}) => ({ code: "SPEND_STOPPED", scope: "company", raiseCompanyId: "co-1", ...o });
const run = (o: object = {}) => ({ id: "r1", status: "FAILED", companyId: "co-1", spendStop: stop(), ...o });

describe("readSpendStop", () => {
  it("reads the documented shape", () => {
    expect(readSpendStop(run())).toEqual({ scope: "company", raiseCompanyId: "co-1" });
    expect(readSpendStop(run({ spendStop: stop({ scope: "project", raiseCompanyId: null }) }))).toEqual({ scope: "project", raiseCompanyId: null });
  });
  it.each([undefined, null, "x", [], {}, { code: "OTHER", scope: "company" }, { code: "SPEND_STOPPED", scope: "galaxy" },
    { code: "SPEND_STOPPED", scope: 3 }, { code: "SPEND_STOPPED", scope: "company", raiseCompanyId: 7 },
    { code: "SPEND_STOPPED", scope: "company", raiseCompanyId: "a/b" }])("reads nothing from %j", (spendStop) => {
    expect(readSpendStop({ spendStop })).toBeNull();
  });
  it("reads nothing from a non-object detail", () => {
    expect(readSpendStop(null)).toBeNull();
    expect(readSpendStop("FAILED")).toBeNull();
  });
});

describe("spendStopOffers", () => {
  it("offers a raise only on scope company, a named company and the same company id", () => {
    expect(spendStopOffers(run()).raiseCompanyId).toBe("co-1");
    expect(spendStopOffers(run({ spendStop: stop({ scope: "tenant" }) })).raiseCompanyId).toBeNull();
    expect(spendStopOffers(run({ spendStop: stop({ raiseCompanyId: null }) })).raiseCompanyId).toBeNull();
    expect(spendStopOffers(run({ companyId: "co-2" })).raiseCompanyId).toBeNull();
    expect(spendStopOffers(run({ companyId: undefined })).raiseCompanyId).toBeNull();
  });
  it("offers nothing without the server field, whatever the error text says", () => {
    const o = spendStopOffers({ id: "r1", status: "FAILED", companyId: "co-1", error: "Spend limit reached" } as never);
    expect(o).toEqual({ stopped: null, raiseCompanyId: null, canEnd: false });
    expect(spendStopOffers(run({ spendStop: null }))).toEqual({ stopped: null, raiseCompanyId: null, canEnd: false });
    expect(spendStopOffers(null)).toEqual({ stopped: null, raiseCompanyId: null, canEnd: false });
  });
  it("offers ending only while the run is still stoppable", () => {
    expect(spendStopOffers(run()).canEnd).toBe(false);
    expect(spendStopOffers(run({ status: "RUNNING" })).canEnd).toBe(true);
    expect(spendStopOffers(run({ status: "WHAT" })).canEnd).toBe(false);
    expect(spendStopOffers(run({ id: 5 })).canEnd).toBe(false);
  });
  it("reports a stop without any offer for scopes the phone cannot raise", () => {
    const o = spendStopOffers(run({ spendStop: stop({ scope: "agent", raiseCompanyId: null }) }));
    expect(o.stopped?.scope).toBe("agent");
    expect(o.raiseCompanyId).toBeNull();
  });
});
