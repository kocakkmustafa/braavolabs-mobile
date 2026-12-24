import { createElement } from "react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const ui = vi.hoisted(() => ({ on: true, app: [] as ((state: string) => void)[] }));
vi.mock("react-native", () => ({ Text: "Text", AppState: { addEventListener: (_: string, call: (state: string) => void) => {
  ui.app.push(call);
  return { remove: () => { ui.app.splice(ui.app.indexOf(call), 1); } };
} } }));
vi.mock("./api", () => ({ get RUN_LOCATION() { return ui.on; } }));
vi.mock("./i18n", () => ({ useT: () => (key: string) => key }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
import { RunPlace } from "../components/RunPlace";
import { mountScreen } from "./screenMount";
import { checkLocationLabel, locationLabel } from "./scheduleDisclosure";
import { SUPPORTED_LOCALES } from "./localeRegistry";

let row: object;
let screen: ReturnType<typeof mountScreen> | undefined;
const close = () => { screen?.unmount(); screen = undefined; expect(ui.app).toEqual([]); };
const draw = async (run: object) => {
  close();
  row = run;
  screen = mountScreen(() => createElement(RunPlace, { run: row }));
};
const text = () => screen!.all().find(n => n.type === "Text")?.children.join("") ?? null;
const run = (executionHost: unknown, status = "RUNNING") => ({ id: "r", status, executionHost });
beforeEach(() => { ui.on = true; vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] }); });
afterEach(() => { close(); vi.useRealTimers(); });

it("names the server or the computer on a running row", async () => {
  await draw(run("server"));
  expect(text()).toBe("launch.hostLabel: launch.hostServer");
  await draw(run("computer"));
  expect(text()).toBe("launch.hostLabel: launch.hostComputer");
});

it("draws nothing for unknown, an old server, another word, a run that does not run, or a build with it off", async () => {
  for (const one of [run("unknown"), run(undefined), run("SERVER"), run({}), run("server", "COMPLETED"), run("server", "PAUSED")]) {
    await draw(one);
    expect(text()).toBeNull();
  }
  ui.on = false;
  await draw(run("server"));
  expect(text()).toBeNull();
});

it("drops an answer after 60 seconds, also when the app slept, and a new mount does not make it young again", async () => {
  const old = run("server");
  await draw(old);
  vi.advanceTimersByTime(59_999);
  expect(text()).not.toBeNull();
  await draw(old);
  vi.advanceTimersByTime(1);
  expect(text()).toBeNull();
  await draw(run("server"));
  expect(text()).not.toBeNull();
  vi.setSystemTime(Date.now() + 61_000);
  ui.app.forEach(call => call("active"));
  expect(text()).toBeNull();
});

it.each(["app/(tabs)/index.tsx", "app/(tabs)/workflows.tsx", "app/(tabs)/approvals.tsx"])("%s draws it on its run rows", file => {
  expect(readFileSync(file, "utf8")).toMatch(/<RunPlace run=\{(run|r)\} \/>/);
});

it("the check of a scheduled job speaks every language of the app", () => {
  const until = Date.now() + 5000;
  const all = SUPPORTED_LOCALES.map(locale => [checkLocationLabel(locale), locationLabel(locale, null, false), locationLabel(locale, null, true),
    locationLabel(locale, { host: "server", runId: "run-123456", until }, false),
    locationLabel(locale, { host: "computer", runId: "run-123456", suffix: "0123456789ab", until }, false)]);
  for (const one of [0, 1, 2]) expect(new Set(all.map(row => row[one])).size).toBe(SUPPORTED_LOCALES.length);
  for (const row of all) {
    expect(row[3]).toContain("…123456");
    expect(row[4]).toContain("0123456789ab");
    expect(row.join(" ")).not.toContain("undefined");
  }
});
