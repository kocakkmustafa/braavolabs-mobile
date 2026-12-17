import { resolve } from "node:path";
import { expect, it } from "vitest";
import { screenHarness } from "./approval-handler-harness";

function dashboard() {
  const h = screenHarness(resolve(process.cwd(), "app/(tabs)/index.tsx"), "mobile", "dashboard");
  h.tile = (key: string) => h.find((n: any) => n.props?.label === "dashboard." + key).props;
  return h;
}

const offline = async () => { throw new Error("offline"); };

it("distinguishes unavailable counts from observed zeros and drops misleading dots", async () => {
  const h = dashboard();
  h.api.health = h.api.listCompanies = h.api.finance = offline;
  await h.mount();
  for (const key of ["kpiActiveRuns", "pendingApprovals", "kpiWorkspaces"]) {
    expect(h.tile(key).value).toBe("—");
    expect(h.tile(key).dotStatus).toBeUndefined();
  }
  expect(h.tile("kpiSpend").dotStatus).toBeUndefined();
  h.api.health = async () => ({ activeRuns: 0, pendingApprovals: 0 });
  await h.polls[0]();
  h.render();
  expect(h.tile("kpiActiveRuns").value).toBe(0);
  expect(h.tile("pendingApprovals").value).toBe(0);
  h.unmount();
});

it.each([offline, async () => ({})])("requires an activity list before showing quiet day %#", async read => {
  const h = dashboard();
  const quiet = () => h.find((n: any) => n.props?.title === "home.quietDay");
  h.api.activityLog = read;
  await h.mount();
  expect(quiet()).toBeUndefined();
  const retry = h.find((n: any) => n.type?.name === "ConnErrorCard");
  h.api.activityLog = async () => ({ logs: [] });
  await retry.props.onRetry();
  h.render();
  expect(quiet()).toBeDefined();
  h.unmount();
});

it("does not count a superseded poll as fresh or overwrite current metrics", async () => {
  const h = dashboard();
  h.render();
  let finish!: () => void;
  h.api.health = () => new Promise(resolve => { finish = () => resolve({ activeRuns: 8 }); });
  const old = h.polls[0]();
  h.api.health = async () => ({ activeRuns: 2, pendingApprovals: 1 });
  await h.find((n: any) => n.props?.refreshControl).props.refreshControl.props.onRefresh();
  h.render();
  expect(h.find((n: any) => n.props?.title === "nav.commandCenter").props.subtitle).toBe("dashboard.liveUpdated");
  const updated = h.states.find((value: any) => value?.toISOString);
  expect(updated).toBeDefined();
  finish();
  await old;
  expect(h.states).toContain(updated);
  h.api.health = offline;
  await h.polls[0]();
  h.render();
  expect(h.tile("kpiActiveRuns").value).toBe(2);
  expect(h.find((n: any) => n.type?.name === "StaleBanner")).toBeDefined();
  h.unmount();
});
