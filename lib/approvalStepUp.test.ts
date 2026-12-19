import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import { screenHarness } from "./approval-handler-harness";

async function setup(home = false, details: unknown = { risk: "high" }) {
  const h = screenHarness(resolve("app/(tabs)", home ? "index.tsx" : "approvals.tsx"), "mobile", home ? "dashboard" : "queue");
  h.row.details = details;
  h.authenticate = vi.fn(async () => ({ success: true }));
  await h.mount();
  return h;
}

it.each([false, true])("requires strong biometrics or system credential, no replay (home=%s)", async home => {
  const h = await setup(home);
  await h.decide();
  expect(h.authenticate).toHaveBeenCalledWith(expect.objectContaining({
    biometricsSecurityLevel: "strong", disableDeviceFallback: false, requireConfirmation: true,
  }));
  expect(h.postCount()).toBe(1);
  expect(h.calls.find((call: string[]) => call[0] === "post").at(-1).canReplayAfterRefresh()).toBe(false);
});

it.each(["cancel", "unsupported", "malformed", "missing module"])("fails closed for %s and prompts again", async failure => {
  const h = await setup();
  if (failure === "missing module") h.authenticate.mockRejectedValueOnce(new Error("unavailable"));
  else h.authenticate.mockResolvedValueOnce({ success: failure === "malformed" ? "true" : false, error: failure });
  await h.decide();
  expect(h.postCount()).toBe(0);
  await h.decide();
  expect(h.authenticate).toHaveBeenCalledTimes(2);
  expect(h.postCount()).toBe(1);
});

it.each(["account", "background", "blur", "replacement", "removed"])("discards success after %s", async change => {
  const h = await setup();
  h.authenticate.mockImplementationOnce(async () => {
    if (change === "account") h.session.generation++;
    if (change === "background") { h.appState("background"); h.appState("active"); }
    if (change === "blur") h.blur();
    if (change === "replacement" || change === "removed") {
      h.approvalList = change === "removed" ? [] : [{ ...h.row, description: "replacement" }];
      await h.polls[0]();
    }
    return { success: true };
  });
  await h.decide();
  expect(h.authenticate).toHaveBeenCalledOnce();
  expect(h.postCount()).toBe(0);
});

it.each([null, { risk: "medium" }, { risk: "critical" }, { risk: "low", reversible: false }])("guards %j", async details => {
  const h = await setup(false, details);
  await h.decide();
  expect(h.authenticate).toHaveBeenCalledOnce();
});

it.each(["APPROVED", "REJECTED"])("keeps ordinary low risk approval and denial available (%s)", async choice => {
  const h = await setup(false, choice === "APPROVED" ? { risk: "low", reversible: true } : { risk: "high" });
  h.response.decision = choice;
  await h.decide(choice);
  expect(h.authenticate).not.toHaveBeenCalled();
  expect(h.postCount()).toBe(1);
});

it.each([28, 29, "30", NaN])("does not open an unsupported Android prompt (%s)", async version => {
  const h = await setup();
  h.version = version;
  await h.decide();
  expect(h.authenticate).not.toHaveBeenCalled();
  expect(h.postCount()).toBe(0);
});
