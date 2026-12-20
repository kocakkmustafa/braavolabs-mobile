import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canSelectModel, ModelAuthorityProtocolError, parseBudgetView, parseModelsOverview, resolveModelAuthority,
  type BudgetView, type ModelRow,
} from "./modelAuthority";

const row = (o: Partial<ModelRow> = {}): ModelRow =>
  ({ id: "m1", provider: "ANTHROPIC", source: "byok", accessMode: null, costThisMonthUsd: null, runCountThisMonth: 0, ...o });
const budget = (state: BudgetView["state"]): BudgetView => ({ state, limitUsd: null, spentUsd: null });

describe("resolveModelAuthority (spending policy)", () => {
  it("local models are exempt even when the budget is reached", () => {
    const a = resolveModelAuthority(row({ source: "local" }), budget("over"));
    expect(a).toMatchObject({ key: "local", usable: true, approval: null });
  });
  it("platform keys are off with no approval path, whatever the budget", () => {
    for (const b of [budget("none"), budget("ok"), null]) {
      expect(resolveModelAuthority(row({ source: "platform" }), b)).toMatchObject({ key: "platformOff", usable: false, approval: "none" });
    }
  });
  it("own key is metered while the budget is not reached", () => {
    for (const s of ["none", "ok", "warn"] as const) {
      expect(resolveModelAuthority(row(), budget(s))).toMatchObject({ key: "metered", usable: true });
    }
  });
  it("budget limit 0 means paid calls are off", () => {
    expect(resolveModelAuthority(row(), { state: "ok", limitUsd: 0, spentUsd: 0 })).toMatchObject({ key: "budgetReached", usable: false });
  });
  it("own key stops at the budget with raise-or-terminate", () => {
    expect(resolveModelAuthority(row(), budget("over"))).toMatchObject({ key: "budgetReached", usable: false, approval: "raise-or-terminate" });
  });
  it("fails closed: unreadable budget or unknown source is unavailable", () => {
    expect(resolveModelAuthority(row(), null)).toMatchObject({ key: "unverified", usable: false });
    expect(resolveModelAuthority(row({ source: null }), budget("ok"))).toMatchObject({ key: "unverified", usable: false });
  });
  it("changing needs a usable model AND server read_write (the server sends null today)", () => {
    expect(canSelectModel(row(), budget("ok"))).toBe(false);
    expect(canSelectModel(row({ accessMode: "read" }), budget("ok"))).toBe(false);
    expect(canSelectModel(row({ accessMode: "read_write" }), budget("ok"))).toBe(true);
    expect(canSelectModel(row({ accessMode: "read_write" }), budget("over"))).toBe(false);
    expect(canSelectModel(row({ accessMode: "read_write", source: "platform" }), budget("ok"))).toBe(false);
    expect(canSelectModel(undefined, budget("ok"))).toBe(false);
  });
});

describe("parsers", () => {
  const wire = (models: unknown[]) => ({ autoSelection: { enabled: null }, models, generatedAt: "2026-12-20T00:00:00Z", costWindow: {} });
  it("reads the server overview shape", () => {
    const v = parseModelsOverview(wire([{ id: "m1", provider: "OLLAMA", source: "local", access: { scope: "agent", mode: null }, costThisMonthUsd: "0.000000", runCountThisMonth: 3 }]));
    expect(v.rows[0]).toEqual({ id: "m1", provider: "OLLAMA", source: "local", accessMode: null, costThisMonthUsd: "0.000000", runCountThisMonth: 3 });
  });
  it("rejects bad source, mode, duplicate or unsafe ids and non-objects", () => {
    expect(parseModelsOverview(wire([{ id: "m1", source: "free" }])).rows[0]!.source).toBeNull();
    expect(() => parseModelsOverview(wire([{ id: "m1", source: null, access: { mode: "write" } }]))).toThrow(ModelAuthorityProtocolError);
    expect(() => parseModelsOverview(wire([{ id: "m1" }, { id: "m1" }]))).toThrow(ModelAuthorityProtocolError);
    expect(() => parseModelsOverview(wire([{ id: "a b" }]))).toThrow(ModelAuthorityProtocolError);
    expect(() => parseModelsOverview(null)).toThrow(ModelAuthorityProtocolError);
    expect(() => parseModelsOverview({ models: {} })).toThrow(ModelAuthorityProtocolError);
  });
  it("budget must belong to the same company and carry a known state", () => {
    const ok = { companyId: "c1", budget: { state: "over", limitUsd: 5, spentUsd: 6 } };
    expect(parseBudgetView(ok, "c1")).toEqual({ state: "over", limitUsd: 5, spentUsd: 6 });
    expect(() => parseBudgetView(ok, "c2")).toThrow(ModelAuthorityProtocolError);
    expect(() => parseBudgetView({ companyId: "c1", budget: { state: "x" } }, "c1")).toThrow(ModelAuthorityProtocolError);
    expect(parseBudgetView({ companyId: "c1", budget: { state: "ok", limitUsd: -1, spentUsd: "3" } }, "c1")).toMatchObject({ limitUsd: null, spentUsd: null });
  });
});

describe("wiring", () => {
  it("the section is read-only, mounted on the company screen, and sends no write", () => {
    const section = readFileSync("components/ModelLimitsSection.tsx", "utf8");
    expect(section).not.toMatch(/method:\s*"(PATCH|PUT|POST|DELETE)"/);
    expect(section).toMatch(/companyModelsOverview/);
    expect(readFileSync("app/companies/[id].tsx", "utf8")).toMatch(/<ModelLimitsSection token=\{token\} companyId=\{id\}/);
  });
  it("api reads only the two existing server routes", () => {
    const api = readFileSync("lib/api.ts", "utf8");
    expect(api).toMatch(/\/companies\/\$\{encodeURIComponent\(companyId\)\}\/models/);
    expect(api).toMatch(/\/companies\/\$\{encodeURIComponent\(companyId\)\}\/summary/);
  });
});
