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

async function details(runId = "live", target = "answer") {
  const h = dashboard();
  h.row = { ...h.row, type: "INPUT", runId: target };
  h.api.listRuns = async () => ({ runs: [{ id: runId, status: "RUNNING" }] });
  await h.mount();
  h.run = () => h.find((n: any) => n.props?.run);
  h.links = () => {
    const run = h.run().props.onPress;
    const answer = h.card().props.onOpen;
    return () => { run(); answer(); };
  };
  h.routes = () => h.calls.filter(([op]: string[]) => op === "push").map(([, path]: string[]) => path);
  return h;
}

it.each(["blur", "refocus", "account", "unmount"])("retires both dashboard detail links on %s", async reason => {
  const h = await details();
  const open = h.links();
  if (reason === "account") h.session.generation++;
  if (reason === "unmount") h.unmount();
  if (reason === "blur" || reason === "refocus") {
    h.focused = false;
    h.blur();
    h.focused = reason === "refocus";
  }
  open();
  expect(h.routes()).toEqual([]);
  h.render();
  if (reason === "account") expect(h.run()).toBeUndefined();
  if (reason === "refocus") {
    h.links()();
    expect(h.routes()).toEqual(["/runs/live", "/runs/answer"]);
  }
});

it("revokes replaced targets before slow metrics settle and before repaint", async () => {
  const h = await details();
  const open = h.links();
  let finish!: () => void;
  h.api.health = () => new Promise(resolve => { finish = () => resolve({}); });
  h.api.listRuns = async () => ({ runs: [{ id: "next", status: "RUNNING" }] });
  h.row = { ...h.row, runId: "changed" };
  const poll = h.polls[0]();
  await Promise.resolve();
  await Promise.resolve();
  open();
  finish();
  await poll;
  h.render();
  open();
  h.links()();
  expect(h.routes()).toEqual(["/runs/next", "/runs/changed"]);
});

it("never routes malformed dashboard path segments", async () => {
  const h = await details("../settings", "other?x");
  h.run()?.props.onPress();
  h.card().props.onOpen();
  expect(h.routes()).toEqual([]);
});

it("keeps cached links offline but clears both on access denial", async () => {
  const h = await details();
  h.api.listRuns = h.api.listApprovals = offline;
  await h.polls[0]();
  h.render();
  const open = h.links();
  open();
  h.api.listRuns = h.api.listApprovals = async () => { throw { status: 403 }; };
  await h.polls[0]();
  open();
  h.render();
  expect(h.run()).toBeUndefined();
  expect(h.card()).toBeUndefined();
  expect(h.routes()).toEqual(["/runs/live", "/runs/answer"]);
});

it("does not route duplicate run or approval IDs", async () => {
  const h = await details();
  const run = { id: "live", status: "RUNNING" };
  h.api.listRuns = async () => ({ runs: [run, run] });
  h.api.listApprovals = async () => [h.row, { ...h.row, runId: "other" }];
  await h.polls[0]();
  h.render();
  expect(h.run()).toBeUndefined();
  h.card()?.props.onOpen();
  expect(h.routes()).toEqual([]);
});

it.each(["health", "listRuns", "listApprovals"])("retires the lock screen sample immediately on %s denial even if a different read hangs", async method => {
  const h = dashboard();
  const sample = () => h.find((n: any) => n.props && "sample" in n.props).props.sample;
  h.api.health = async () => ({ activeRuns: 1, pendingApprovals: 2, private: "omitted" });
  await h.mount();
  // Lock pending is bound to the one authenticated pending row, never above health (MOB-11).
  expect(sample()).toEqual({ active: 1, pending: 1, generation: 1, started: expect.any(Number) });
  let finish!: () => void;
  h.api.usage = () => new Promise(resolve => { finish = () => resolve({}); });
  h.api[method] = async () => { throw { status: 403 }; };
  const controller = new AbortController();
  const pending = h.polls[0](controller.signal);
  controller.abort();
  await new Promise(resolve => setTimeout(resolve, 0));
  h.render();
  expect(sample()).toBeNull();
  finish();
  await pending;
  h.render();
  expect(sample()).toBeNull();
  h.unmount();
});
