import type { AuthSessionSnapshot } from "./api";
import { phoneMatches, type PhoneSession } from "./approvalRecipient";
import { validTarget } from "./approvalTarget";
import { computerLocation } from "./computerLocation";
import { takeAssignment, readReport, type State } from "./computerSignalSource";

const consumed = new WeakSet<object>();
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const id = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_:-]{1,200}$/.test(v);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;

// One foreground subscription per verified snapshot. current must invalidate
// synchronously on refresh failure, supersession, blur or auth change.
// Clock and request start share a monotonic time base. Never renew locally.
export function computerSignal(
  source: unknown,
  owner: AuthSessionSnapshot,
  phone: PhoneSession,
  current: () => boolean,
  now: () => number,
) {
  const snapshot = takeAssignment(source);
  if (!snapshot || consumed.has(snapshot)) return null;
  consumed.add(snapshot);
  const { run, requestStart, lease } = snapshot;
  type Route = Omit<typeof lease, "sequence">;
  const location = computerLocation(run);
  const a = run.executionAssignment as Partial<Route>;
  if (
    !location ||
    !lease ||
    "reviewOnly" in run ||
    "reviewOnly" in lease ||
    run.completedAt != null ||
    !phoneMatches(phone, owner) ||
    !Number.isFinite(requestStart) ||
    requestStart < 0 ||
    !positive(lease.sequence) ||
    ![lease.tenantId, lease.userId, lease.deviceId, lease.keyId].every(id) ||
    ![lease.assignmentId, lease.computerId, lease.connectionId].every(
      (v) => typeof v === "string" && uuid.test(v),
    ) ||
    !lease.computerId.endsWith(location.computer) ||
    !validTarget(lease.runId) ||
    !validTarget(lease.stepId) ||
    lease.runId !== run.id ||
    lease.stepId !== a.stepId ||
    lease.startedAt !== a.startedAt ||
    lease.sessionId !== a.sessionId ||
    lease.revision !== a.revision ||
    lease.tenantId !== owner.tenantId ||
    lease.userId !== owner.userId
  )
    return null;
  const { sequence: initial, ...route } = lease;
  const keys = Object.keys(route) as (keyof Route)[];
  if (keys.length !== 12) return null;
  const handle = phone.handle();
  const session = { ...owner };
  const { ttlMs } = location;
  let last = requestStart;
  let sequence = initial;
  let state: State = "running";
  let closed = false;
  function live() {
    if (closed) return false;
    const time = now();
    const credential = phone.credential?.();
    closed =
      !Number.isFinite(time) ||
      time < last ||
      time - requestStart >= ttlMs ||
      !current() ||
      !phoneMatches(phone, session) ||
      owner.token !== session.token ||
      owner.generation !== session.generation ||
      owner.userId !== session.userId ||
      owner.tenantId !== session.tenantId ||
      !handle ||
      handle !== phone.handle() ||
      credential?.deviceId !== route.deviceId ||
      credential.keyId !== route.keyId;
    last = time;
    return !closed;
  }
  if (!live()) return null;
  return {
    close() {
      closed = true;
    },
    read() {
      return live() ? state : null;
    },
    // Ordered state snapshots, not deltas. A gap may skip an old warning.
    // Recovery requires a newer authenticated running report. A timeout,
    // wake hint or restored socket alone cannot establish running.
    consume(report: unknown) {
      if (!live() || state === "disconnected") return null;
      const event = readReport(report);
      if (
        !event ||
        typeof event !== "object" ||
        Array.isArray(event) ||
        Object.keys(event).length !== keys.length + 2 ||
        !keys.every(
          (k) => Object.prototype.hasOwnProperty.call(event, k) && event[k] === route[k],
        ) ||
        !Object.prototype.hasOwnProperty.call(event, "state") ||
        !Object.prototype.hasOwnProperty.call(event, "sequence") ||
        !positive(event.sequence) ||
        event.sequence <= sequence ||
        !["sleep", "disconnected", "running"].includes(event.state)
      )
        return null;
      sequence = event.sequence;
      if (state === event.state) return null;
      state = event.state;
      return state;
    },
  };
}
