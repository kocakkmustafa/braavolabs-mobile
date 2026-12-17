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

describe.each(["index", "companies"])("%s workspace links", tab => {
  const empty = (h: any) => h.find((n: any) => n.props?.title === "empty.workspaceTitle");
  const refresh = async (h: any) => { await h.polls[0](); h.render(); };

  it("retires the old iOS plan button after activation", async () => {
    const h = workspaceTab(tab);
    h.os = "ios";
    await h.mount();
    const choose = empty(h).props.onAction;
    choose();
    h.api.me = async () => ({ tenant: { plan: "INDIVIDUAL" } });
    await refresh(h);
    choose();
    expect(h.calls.filter(([kind]: string[]) => kind === "push")).toEqual([["push", "/settings/plans"]]);
    expect(empty(h).props.actionLabel).toBe("empty.openWeb");
    h.unmount();
  });

  it.each(["populated", "offline", "plan change", "same"])("scopes retries across a %s refresh", async change => {
    const h = workspaceTab(tab);
    const urls: string[] = [];
    h.openUrl = async (url: string) => { urls.push(url); return false; };
    await h.mount();
    const action = empty(h).props.onAction;
    await action();
    const retry = h.alerts[0][2][1].onPress;
    const list = h.api.listCompanies;
    if (change === "populated") h.api.listCompanies = async () => [{ id: "one", name: "Synthetic" }];
    if (change === "offline") h.api.listCompanies = async () => { throw new Error("offline"); };
    if (change === "plan change") h.api.me = async () => ({ tenant: { plan: "INDIVIDUAL" } });
    await refresh(h);
    h.api.listCompanies = list;
    await refresh(h);
    await retry();
    if (change !== "same") {
      await action();
      expect(urls).toHaveLength(1);
      await empty(h).props.onAction();
    }
    expect(urls).toEqual(Array(2).fill("https://app.braavolabs.com/dashboard"));
    h.unmount();
  });

  it("drops a delayed failure after the empty screen disappears", async () => {
    const h = workspaceTab(tab);
    let finish!: (opened: boolean) => void;
    h.openUrl = () => new Promise(resolve => { finish = resolve; });
    await h.mount();
    const pending = empty(h).props.onAction();
    h.api.listCompanies = async () => [{ id: "one", name: "Synthetic" }];
    await refresh(h);
    finish(false);
    await pending;
    expect(h.alerts).toHaveLength(0);
    h.unmount();
  });
});
