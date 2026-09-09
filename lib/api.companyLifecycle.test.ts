import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import ts from "typescript";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
import { api, ApiError, OfflineBlockedError, setApiRefreshHook, setOfflineModeAccessor } from "./api";

const fetchSpy = vi.fn();
beforeEach(() => {
  fetchSpy.mockReset();
  vi.stubGlobal("fetch", fetchSpy);
  setApiRefreshHook(null);
  setOfflineModeAccessor(null);
});
afterEach(() => {
  setApiRefreshHook(null);
  setOfflineModeAccessor(null);
  vi.unstubAllGlobals();
});
const response = (value: unknown, status = 200) => ({ ok: status < 400, status, json: async () => value });

describe("actual company lifecycle API contract", () => {
  it.each([["PAUSED", "pause"], ["ACTIVE", "resume"]] as const)("%s uses the exact POST %s endpoint and consumes the status response", async (status, action) => {
    fetchSpy.mockResolvedValueOnce(response({ success: true, status }));
    await expect(api.setCompanyStatus("fixture-token", "company-id", status)).resolves.toEqual({ success: true, status });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, options] = fetchSpy.mock.calls[0];
    expect(url).toBe(`https://api.braavolabs.com/api/v1/companies/company-id/${action}`);
    expect(options.method).toBe("POST");
    expect(options.body).toBeUndefined();
    expect(options.headers.Authorization).toBe("Bearer fixture-token");
  });

  it.each(["ACTIVE", "PAUSED", "DRAFT", "ARCHIVED", "FUTURE", undefined])("GET detail preserves company status %s without a second request", async status => {
    const wire = { id: "pipeline-id", companyId: "company-id", name: "User workflow", enabled: false, steps: [], company: { id: "company-id", status } };
    fetchSpy.mockResolvedValueOnce(response(wire));
    await expect(api.getPipeline("fixture-token", "pipeline-id")).resolves.toEqual(wire);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe("https://api.braavolabs.com/api/v1/pipelines/pipeline-id");
  });

  it("keeps lifecycle 404 and run 409 typed and does not replay them", async () => {
    fetchSpy.mockResolvedValueOnce(response({ error: "Company not found or not active" }, 404));
    await expect(api.setCompanyStatus("fixture-token", "c", "PAUSED")).rejects.toMatchObject({ status: 404, name: "ApiError" });
    fetchSpy.mockResolvedValueOnce(response({ error: "Company is paused or archived" }, 409));
    await expect(api.triggerRun("fixture-token", "p")).rejects.toBeInstanceOf(ApiError);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it.each(["ACTIVE", "PAUSED"] as const)("%s does not silently expand the saved offline allowlist", async status => {
    setOfflineModeAccessor(() => true);
    await expect(api.setCompanyStatus("fixture-token", "c", status)).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("preserves archive DELETE and its success-only response", async () => {
    fetchSpy.mockResolvedValueOnce(response({ success: true }));
    await expect(api.archiveCompany("fixture-token", "c")).resolves.toEqual({ success: true });
    expect(fetchSpy.mock.calls[0][0]).toBe("https://api.braavolabs.com/api/v1/companies/c");
    expect(fetchSpy.mock.calls[0][1].method).toBe("DELETE");
  });

  it("the real TypeScript surface narrows lifecycle targets and declares optional detail company status", () => {
    const source = ts.createSourceFile("api.ts", readFileSync(new URL("./api.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true);
    const pipeline = source.statements.find((n): n is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(n) && n.name.text === "Pipeline")!;
    const company = pipeline.members.find(n => n.name?.getText(source) === "company") as ts.PropertySignature | undefined;
    expect(company?.questionToken).toBeDefined();
    expect(company?.type?.getText(source)).toContain("status");
    let setter: ts.ArrowFunction | undefined;
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && node.name.getText(source) === "setCompanyStatus" && ts.isArrowFunction(node.initializer)) setter = node.initializer;
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(setter?.parameters[2].type?.getText(source)).toBe('"ACTIVE" | "PAUSED"');
    expect(setter?.getText(source)).toMatch(/success:\s*boolean;\s*status:\s*"ACTIVE"\s*\|\s*"PAUSED"/);
  });
});
