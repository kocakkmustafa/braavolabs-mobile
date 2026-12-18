import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { screenHarness } from "./approval-handler-harness";

import { api, setAuthSessionAccessor } from "./api";
vi.mock("./i18n", () => ({ t: (key: string) => key }));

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

const paused = { ...job, enabled: false, scheduleRevision: "c28c4554-1ccf-4d3a-8f04-e53cd84eeec6",
  failureThreshold: 4, pauseReason: "consecutive_failures" };
const scheduled = { ...paused, trigger: undefined };
const reason = "job.failurePause";

function pauses() {
  const h = jobs();
  h.failurePause = true;
  h.api.listCompanies = async () => [alpha];
  h.api.listPipelines = async () => [paused];
  h.api.listScheduledPipelines = async () => [scheduled];
  return h;
}

it("keeps verified failure pauses off by default", async () => {
  const h = pauses();
  delete h.failurePause;
  await h.mount();
  expect(h.text(reason)).toBeUndefined();
  expect(h.text("job.paused")).toBeDefined();
  h.unmount();
});

it.each([
  { scheduleRevision: null }, { scheduleRevision: undefined }, { scheduleRevision: "old" },
  { scheduleRevision: "649ed7dd-3f60-4d08-b42a-9199a6aa8f55" }, { companyId: "b" }, { id: "two" },
  { enabled: true }, { enabled: undefined }, { enabled: 0 }, { trigger: "MANUAL" },
  { pauseReason: null }, { pauseReason: undefined }, { pauseReason: "manual" }, { pauseReason: "UNKNOWN" },
  { failureThreshold: 3 }, { failureThreshold: null }, { failureThreshold: undefined },
])("retires the reason when either list changes %#", async change => {
  const h = pauses();
  await h.mount();
  expect(h.text(reason)).toBeDefined();
  h.api.listScheduledPipelines = async () => [{ ...scheduled, ...change }];
  await h.refresh();
  expect(h.text(reason)).toBeUndefined();
  expect(h.text("job.paused")).toBeDefined();
  h.api.listScheduledPipelines = async () => [scheduled];
  h.api.listPipelines = async () => [{ ...paused, ...change }];
  await h.refresh();
  expect(h.text(reason)).toBeUndefined();
  h.unmount();
});

it.each([{ scheduleRevision: "bad" }, { failureThreshold: -1 }, { failureThreshold: 1.1 },
  { failureThreshold: "4" }, { pauseReason: "unknown" }, { enabled: true }, { trigger: "MANUAL" }])(
  "rejects agreement on unsupported fields %#", async change => {
    const h = pauses();
    h.api.listScheduledPipelines = h.api.listPipelines = async () => [{ ...paused, ...change }];
    await h.mount();
    expect(h.text(reason)).toBeUndefined();
    h.unmount();
  });

it.each(["listPipelines", "listScheduledPipelines", "listCompanies"])("discards the reason on failed %s", async field => {
  const h = pauses();
  await h.mount();
  expect(h.text(reason)).toBeDefined();
  h.api[field] = async () => { throw new Error("offline"); };
  await h.refresh();
  expect(h.text(reason)).toBeUndefined();
  if (field === "listPipelines") expect(h.text(job.name)).toBeUndefined();
  else expect(h.text("job.paused")).toBeDefined();
  h.unmount();
});

it.each(["listPipelines", "listScheduledPipelines"])("rejects duplicate IDs from %s", async field => {
  const h = pauses();
  h.api[field] = async () => [paused, { ...paused, companyId: "b" }];
  await h.mount();
  expect(h.text(reason)).toBeUndefined();
  h.unmount();
});

it.each(["generation", "tenant", "user", "token", "refresh", "blur", "background"])(
  "drops an in-flight result across %s", async change => {
    const h = pauses();
    await h.mount();
    expect(h.text(reason)).toBeDefined();
    let finish!: (rows: unknown[]) => void;
    h.api.listScheduledPipelines = () => new Promise(resolve => { finish = resolve; });
    const pending = h.refresh();
    h.render();
    expect(h.text(reason)).toBeUndefined();
    if (change === "refresh") {
      h.api.listScheduledPipelines = async () => [{ ...scheduled, pauseReason: null }];
      await h.refresh();
    } else if (change === "blur") h.blur();
    else if (change === "background") h.appState("background");
    else if (change === "generation") h.session.generation++;
    else if (change === "tenant") h.session.tenantId = "new";
    else if (change === "user") h.session.userId = "new";
    else h.session.token = "new";
    finish([scheduled]);
    await pending;
    expect(h.text(reason)).toBeUndefined();
    h.unmount();
  });

it("reads both authenticated feeds without caching and never sends a policy update", async () => {
  const h = pauses();
  const send = vi.fn<typeof fetch>();
  h.api.listPipelines = api.listPipelines;
  h.api.listScheduledPipelines = api.listScheduledPipelines;
  setAuthSessionAccessor(() => h.session);
  vi.stubGlobal("fetch", send);
  try {
    send.mockResolvedValueOnce(Response.json([scheduled])).mockResolvedValueOnce(Response.json([paused]));
    await h.mount();
    expect(h.text(reason)).toBeDefined();
    send.mockResolvedValueOnce(Response.json([], { status: 403 })).mockResolvedValueOnce(Response.json([paused]));
    await h.refresh();
    expect(h.text(reason)).toBeUndefined();
    expect(h.text("job.paused")).toBeDefined();
    const feeds = ["/api/v1/pipelines/scheduled", "/api/v1/pipelines?companyId=a"];
    expect(send.mock.calls.map(([url]) => new URL(String(url)).pathname + new URL(String(url)).search)).toEqual([...feeds, ...feeds]);
    for (const [, init] of send.mock.calls) {
      expect(init?.method ?? "GET").toBe("GET");
      expect(init?.cache).toBe("no-store");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-token");
    }
  } finally {
    h.unmount();
    setAuthSessionAccessor(null);
    vi.unstubAllGlobals();
  }
});

it("accepts the scheduled list contract without an optional trigger on either record", async () => {
  const h = pauses();
  const sample = { id: "p1", companyId: "c1", enabled: false,
    scheduleRevision: "c28c4554-1ccf-4d3a-8f04-e53cd84eeec6", pauseReason: "consecutive_failures", failureThreshold: 4 };
  h.api.listCompanies = async () => [{ ...alpha, id: "c1" }];
  h.api.listPipelines = h.api.listScheduledPipelines = async () => [{ ...sample }];
  await h.mount();
  expect(h.text(reason)).toBeDefined();
  h.api.listPipelines = async () => [{ ...sample, trigger: "WEBHOOK" }];
  await h.refresh();
  expect(h.text(reason)).toBeUndefined();
  h.unmount();
});

it("uses the second company feed, isolates a failed sibling and rejects a moved row", async () => {
  const h = pauses();
  const second = { ...paused, companyId: "b", id: "second", name: "Second company" };
  const reads: string[] = [];
  h.api.listCompanies = async () => [alpha, beta];
  h.api.listScheduledPipelines = async () => [second];
  h.api.listPipelines = async (_token: string, id: string) => {
    reads.push(id);
    if (id === "a") throw new Error("denied");
    return [second];
  };
  await h.mount();
  expect(reads).toEqual(["a", "b"]);
  expect(h.warning()).toBeDefined();
  expect(h.text(second.name)).toBeDefined();
  expect(h.text(reason)).toBeDefined();
  h.api.listPipelines = async (_token: string, id: string) => id === "a" ? [second] : [];
  await h.refresh();
  expect(h.text(reason)).toBeUndefined();
  expect(h.text(second.name)).toBeUndefined();
  h.unmount();
});

it.each(["company list", "all pipeline lists"])("drops earlier names after a 403 on %s", async source => {
  const h = pauses();
  h.api.listCompanies = async () => [alpha, beta];
  h.api.listPipelines = async (_token: string, id: string) => id === "a" ? [paused] : [other];
  await h.mount();
  expect(h.text(reason)).toBeDefined();
  expect(h.text(other.name)).toBeDefined();
  const deny = async () => { throw Object.assign(new Error("denied"), { status: 403 }); };
  if (source === "company list") h.api.listCompanies = deny;
  else h.api.listPipelines = deny;
  await h.refresh();
  expect(h.text(reason)).toBeUndefined();
  expect(h.text(job.name)).toBeUndefined();
  expect(h.text(other.name)).toBeUndefined();
  h.unmount();
});
