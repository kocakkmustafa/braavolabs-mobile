import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { screenHarness } from "./approval-handler-harness";
import { api, setAuthSessionAccessor } from "./api";
import { scheduleDisclosure } from "./scheduleDisclosure";
vi.mock("./i18n", () => ({ t: (key: string) => key }));

it("shows server limits only for a matching, fresh schedule in Companies", async () => {
  const h = screenHarness(resolve("app/(tabs)/companies.tsx"), "mobile", "dashboard");

  h.api.listCompanies = async () => [
    { id: "a", name: "Alpha", status: "ACTIVE" },
    { id: "b", name: "Beta", status: "ACTIVE" },
  ];
  h.api.listPipelines = api.listPipelines;
  h.api.listScheduledPipelines = api.listScheduledPipelines;
  setAuthSessionAccessor(() => h.session);
  const job = { id: "j", name: "Daily", companyId: "a", trigger: "SCHEDULED", enabled: true };
  const row = { ...job, nextRunAt: "2099-01-01T00:00:00Z", scheduleExecution: {
    dispatchHost: "server", serverOnlyRunsWithoutClients: true,
    computerStepsRequireConnection: true, assignedComputer: null,
  } };
  let current: unknown = row;
  vi.stubGlobal("fetch", async (url: string) =>
    new URL(url).pathname.endsWith("/scheduled")
      ? current ? Response.json([current]) : Response.json([], { status: 403 })
      : Response.json([job]));
  const note = () => h.find((n: any) => n.props?.children === scheduleDisclosure("en"));
  try {
    await h.mount();
    expect(note()).toBeDefined();
    current = { ...row, id: "second", companyId: "b", name: "Second schedule" };
    await h.polls[0]();
    h.render();
    expect(h.find((n: any) => n.props?.children === "Second schedule")).toBeDefined();
    expect(note()).toBeDefined();
    for (current of [null, { ...row, companyId: "b" }, job, { ...row, enabled: false },
      { ...row, scheduleExecution: { ...row.scheduleExecution, assignedComputer: "unknown" } }]) {
      await h.polls[0]();
      h.render();
      expect(note()).toBeUndefined();
    }
  } finally {
    h.unmount();
    setAuthSessionAccessor(null);
    vi.unstubAllGlobals();
  }
});
