import { resolve } from "node:path";
import { expect, it } from "vitest";
import { screenHarness } from "./approval-handler-harness";

const alpha = { id: "a", name: "Alpha", status: "ACTIVE" };
const beta = { id: "b", name: "Beta", status: "PAUSED" };
const job = { id: "one", companyId: "a", name: "First job", trigger: "SCHEDULED", enabled: true };
const other = { ...job, id: "two", companyId: "b", name: "Second job" };

function jobs() {
  const h = screenHarness(resolve(process.cwd(), "app/(tabs)/companies.tsx"), "mobile", "dashboard");
  h.api.listCompanies = async () => [alpha, beta];
  h.api.listPipelines = async () => [job, other];
  h.text = (value: string) => h.find((n: any) => n.props?.children === value);
  h.refresh = async () => { await h.polls[0](); h.render(); };
  h.warning = () => h.find((n: any) => n.type?.name === "StaleBanner");
  return h;
}

it("restricts jobs to workspaces in the current search and status selection", async () => {
  const h = jobs();
  await h.mount();
  const search = h.find((n: any) => n.props?.placeholder === "companies.searchPlaceholder");
  search.props.onChangeText("alp");
  h.render();
  expect(h.text(job.name)).toBeDefined();
  expect(h.text(other.name)).toBeUndefined();
  search.props.onChangeText("");
  h.find((n: any) => n.props?.options?.includes("PAUSED")).props.onChange("PAUSED");
  h.render();
  expect(h.text(job.name)).toBeUndefined();
  expect(h.text(other.name)).toBeDefined();
  h.unmount();
});

it.each(["2001-01-01T00:00:00Z", "invalid"])("never invents a last run for a missed time %s", async nextRunAt => {
  const h = jobs();
  h.api.listPipelines = async () => [job];
  h.api.listScheduledPipelines = async () => [{ ...job, nextRunAt }];
  await h.mount();
  expect(h.text("time.justNow")).toBeUndefined();
  expect(h.text("job.neverRun")).toBeDefined();
  h.unmount();
});

it.each(["listPipelines", "listScheduledPipelines"])("marks unavailable %s and recovers without orphaned jobs", async field => {
  const h = jobs();
  h.api.listScheduledPipelines = async () => [{ ...job, nextRunAt: "2099-01-01T00:00:00Z" }];
  await h.mount();
  expect(h.text("time.inDays")).toBeDefined();
  const read = h.api[field];
  h.api[field] = async () => { throw new Error("offline"); };
  h.api.listCompanies = async () => [alpha];
  await h.refresh();
  expect(h.text(other.name)).toBeUndefined();
  expect(h.text(job.name)).toBeDefined();
  expect(h.text("time.inDays")).toBeUndefined();
  h.api[field] = read;
  await h.warning().props.onRetry();
  h.render();
  expect(h.warning()).toBeUndefined();
  expect(h.text("time.inDays")).toBeDefined();
  h.unmount();
});

it.each(["offline", "malformed"])("does not advertise a cached next fire after a %s workspace read", async mode => {
  const h = jobs();
  h.api.listScheduledPipelines = async () => [{ ...job, nextRunAt: "2099-01-01T00:00:00Z" }];
  await h.mount();
  expect(h.text("time.inDays")).toBeDefined();
  h.api.listCompanies = async () => {
    if (mode === "offline") throw new Error("offline");
    return null;
  };
  await h.refresh();
  expect(h.warning()).toBeDefined();
  expect(h.text(job.name)).toBeDefined();
  expect(h.text("time.inDays")).toBeUndefined();
  h.unmount();
});
