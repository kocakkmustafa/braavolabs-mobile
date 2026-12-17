import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { screenHarness } from "./approval-handler-harness";

const workspaceTab = (tab: string) =>
  screenHarness(resolve(process.cwd(), "app/(tabs)/" + tab + ".tsx"), "mobile", "dashboard");

describe.each(["index", "companies"])("%s workspace reads", tab => {
  it.each(["listCompanies", "me"])("requires a successful %s before offering onboarding", async field => {
    const h = workspaceTab(tab);
    const original = h.api[field];
    h.api[field] = async () => { throw new Error("unavailable"); };
    await h.mount();
    expect(h.find((n: any) => n.props?.title === "empty.workspaceTitle")).toBeUndefined();
    const error = h.find((n: any) => n.type?.name === "ConnErrorCard");
    expect(error).toBeDefined();
    if (field === "listCompanies") {
      if (tab === "index") {
        expect(h.find((n: any) => n.props?.label === "dashboard.kpiWorkspaces").props.value).toBe("—");
      } else {
        expect(h.find((n: any) => n.props?.title === "nav.companiesTitle").props.subtitle).not.toBe("companies.count");
      }
    }
    h.api[field] = original;
    await error.props.onRetry();
    h.render();
    expect(h.find((n: any) => n.props?.title === "empty.workspaceTitle")).toBeDefined();
    h.unmount();
  });

  it("ignores an older empty response after a newer populated refresh", async () => {
    const h = workspaceTab(tab);
    await h.mount();
    let finish!: (rows: unknown[]) => void;
    h.api.listCompanies = () => new Promise(resolve => { finish = resolve; });
    const pending = h.polls[0]();
    h.api.listCompanies = async () => [{ id: "existing", name: "Synthetic", status: "ACTIVE" }];
    await h.polls[0]();
    finish([]);
    await pending;
    h.render();
    expect(h.find((n: any) => n.props?.title === "empty.workspaceTitle")).toBeUndefined();
    h.unmount();
  });

  it("preserves a cached workspace on a failed refresh", async () => {
    const h = workspaceTab(tab);
    h.api.listCompanies = async () => [{ id: "existing", name: "Synthetic", status: "ACTIVE" }];
    await h.mount();
    h.api.listCompanies = async () => { throw new Error("offline"); };
    await h.polls[0]();
    h.render();
    expect(h.find((n: any) => n.props?.title === "empty.workspaceTitle")).toBeUndefined();
    expect(h.find((n: any) => n.type?.name === "StaleBanner")).toBeDefined();
    h.unmount();
  });
});
