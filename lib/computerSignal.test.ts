import { expect, it, vi } from "vitest";
import { computerSignal } from "./computerSignal";

const route = {
  tenantId: "tenant",
  userId: "owner",
  deviceId: "phone",
  keyId: "key",
  assignmentId: "11111111-1111-4111-8111-111111111111",
  computerId: "22222222-2222-4222-8222-222222222222",
  connectionId: "33333333-3333-4333-8333-333333333333",
  runId: "run",
  stepId: "step",
  startedAt: "2026-12-19T12:00:00.000Z",
  sessionId: "44444444-4444-4444-8444-444444444444",
  revision: 4,
};
const { runId, stepId, startedAt, sessionId, revision, deviceId, keyId, userId, tenantId } = route;
const step = { id: stepId, name: "test", stepIndex: 0, status: "RUNNING", startedAt };
const run = {
  id: runId,
  status: "RUNNING",
  executionHost: "computer" as const,
  steps: [step],
  executionAssignment: {
    runId,
    stepId,
    startedAt,
    sessionId,
    revision,
    computer: "222222222222",
    ttlMs: 500,
  },
  workSessionUsage: {
    version: "work-session-usage.v1",
    operation: "replace",
    sessionId,
    revision,
    closed: false,
    jobs: [{ runId }],
  },
};
// Test-only stand-ins for authenticated reads. No issuer in the app.
const { assignments, reports } = vi.hoisted(() => ({
  assignments: new WeakMap<object, unknown>(),
  reports: new WeakMap<object, unknown>(),
}));
vi.mock("./computerSignalSource", () => ({
  takeAssignment(key: object) {
    const value = assignments.get(key);
    return value ?? null;
  },
  readReport: (key: object) => reports.get(key) ?? null,
}));

it("keeps the production boundary closed even to a forged reader", async () => {
  const actual =
    await vi.importActual<typeof import("./computerSignalSource")>("./computerSignalSource");
  const fake = { snapshot: () => ({ ...route, sequence: 3, state: "sleep" }) };
  expect(actual.takeAssignment(fake)).toBeNull();
  expect(actual.readReport(fake)).toBeNull();
});

function fixture() {
  const controller = new AbortController();
  const owner = { userId, tenantId, generation: 1, token: "session" };
  const phone = {
    ...owner,
    signal: controller.signal,
    enrolled: () => true,
    active: () => true,
    handle: () => "handle",
    credential: () => ({ deviceId, keyId }),
  };
  const clock = { time: 200, current: true };
  const subscribe = (key: object) =>
    computerSignal(
      key,
      owner,
      phone,
      () => clock.current,
      () => clock.time,
    );
  const issue = (changes = {}, binding = {}) => {
    const key = {};
    assignments.set(key, {
      run: { ...run, ...changes },
      requestStart: 100,
      lease: { ...route, sequence: 3, ...binding },
    });
    return key;
  };
  const open = (changes = {}, binding = {}) => subscribe(issue(changes, binding));
  const reader = open()!;
  function report(sequence: number, state: string, changes = {}) {
    const key = {};
    reports.set(key, { ...route, sequence, state, ...changes });
    return key;
  }
  const send = (sequence: number, state: string, changes = {}) =>
    reader.consume(report(sequence, state, changes));
  return { issue, subscribe, report, reader, send, clock, open, phone, owner, controller };
}

it("rejects display, review and pairing alone and stale or absent assignments", () => {
  const { open, issue, subscribe } = fixture();
  expect(subscribe({ ...route, sequence: 3 })).toBeNull();
  const key = issue();
  subscribe(key)!.close();
  expect(subscribe(key)).toBeNull();
  for (const change of [
    { reviewOnly: true },
    { executionAssignment: null },
    { executionHost: "unknown" },
    { status: "PAUSED" },
    { steps: [step, step] },
    { workSessionUsage: { ...run.workSessionUsage, closed: true } },
  ])
    expect(open(change)).toBeNull();
  for (const change of [
    { reviewOnly: true },
    { sequence: 0 },
    { computerId: "222222222222" },
    { deviceId: "other" },
    { keyId: "other" },
    { revision: 5 },
    { stepId: "other" },
    { userId: "other" },
    { tenantId: "other" },
  ])
    expect(open({}, change)).toBeNull();
});

it("rejects every misrouted field without advancing the cursor", () => {
  const { reader, send } = fixture();
  expect(reader.consume({ ...route, sequence: 9, state: "sleep" })).toBeNull();
  for (const k of Object.keys(route))
    expect(
      send(9, "sleep", {
        [k]: k === "computerId" ? "aaaaaaaa-2222-4222-8222-222222222222" : "other",
      }),
    ).toBeNull();
  expect(send(9, "sleep", { reviewOnly: true })).toBeNull();
  expect(reader.read()).toBe("running");
  expect(send(4, "sleep")).toBe("sleep");
});

it("deduplicates snapshots, rejects replay and recovers only on newer running", () => {
  const { reader, send } = fixture();
  for (const n of [NaN, Infinity, 4.1, Number.MAX_SAFE_INTEGER + 1, 3, 2])
    expect(send(n, "sleep")).toBeNull();
  expect(send(4, "sleep")).toBe("sleep");
  expect(send(4, "running")).toBeNull();
  expect(send(5, "sleep")).toBeNull();
  expect(send(9, "sleep")).toBeNull();
  expect(send(8, "running")).toBeNull();
  expect(send(10, "wake")).toBeNull();
  expect(reader.read()).toBe("sleep");
  expect(send(10, "running")).toBe("running");
  expect(send(6, "disconnected")).toBeNull();
  expect(reader.read()).toBe("running");
});

it("requires a fresh assignment after disconnect and isolates delayed reports", () => {
  const { send, reader, open, report } = fixture();
  expect(send(4, "disconnected")).toBe("disconnected");
  expect(send(5, "running")).toBeNull();
  expect(reader.read()).toBe("disconnected");
  const next = {
    stepId: "next",
    assignmentId: route.connectionId,
    connectionId: route.assignmentId,
  };
  const recovered = open(
    {
      steps: [{ ...step, id: "next" }],
      executionAssignment: { ...run.executionAssignment, stepId: "next" },
    },
    next,
  )!;
  expect(recovered.read()).toBe("running");
  expect(recovered.consume(report(8, "disconnected"))).toBeNull();
  expect(recovered.consume(report(4, "sleep", next))).toBe("sleep");
});

it("includes request time, never renews and fails closed on clock faults", () => {
  for (const time of [600, 199, NaN, Infinity]) {
    const { clock, reader, send } = fixture();
    clock.time = 599;
    expect(send(4, "sleep")).toBe("sleep");
    clock.time = time;
    expect(reader.read()).toBeNull();
    clock.time = 599;
    expect(send(5, "running")).toBeNull();
  }
});

it("retires the subscription on foreground, credential or owner loss", () => {
  for (const field of [
    "close",
    "abort",
    "current",
    "device",
    "key",
    "handle",
    "generation",
    "token",
    "enrollment",
  ]) {
    const { clock, reader, send, phone, controller, owner } = fixture();
    if (field === "close") reader.close();
    if (field === "abort") controller.abort();
    if (field === "current") clock.current = false;
    if (field === "device") phone.credential = () => ({ deviceId: "new", keyId });
    if (field === "key") phone.credential = () => ({ deviceId, keyId: "new" });
    if (field === "handle") phone.handle = () => "new";
    if (field === "generation") owner.generation++;
    if (field === "token") owner.token = "new";
    if (field === "enrollment") phone.enrolled = () => false;
    expect(send(4, "sleep")).toBeNull();
    clock.current = true;
    expect(reader.read()).toBeNull();
  }
});
