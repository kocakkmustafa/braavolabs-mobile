// Requires a clean native build with the lock status plugin enabled as well.
export const LOCK_STATUS = false;

export type LockSample = { active: number; pending: number; started: number };
export type LockBridge = {
  publish(active: number, pending: number, activeLabel: string, pendingLabel: string, start: boolean): void;
  clear(): void;
};

export function createLockFeed(bridge: LockBridge, current: () => boolean) {
  let enabledAt: number | null = null;
  let started = false;
  function stop() {
    enabledAt = null;
    started = false;
    bridge.clear();
    return false;
  }
  return {
    stop,
    enable(now: number) {
      if (!current()) return false;
      enabledAt = now;
      started = false;
      return true;
    },
    update(sample: LockSample | null, now: number, runs: string, approvals: string) {
      if (enabledAt === null) return false;
      if (!sample || !current()) return stop();
      const { active, pending, started: at } = sample;
      if (at < enabledAt) return true; // An in-flight fetch predates opt-in.
      if (!Number.isSafeInteger(at) || at > now || now - at > 15_000 ||
          !Number.isSafeInteger(active) || active < 0 || !Number.isSafeInteger(pending) || pending < 0 ||
          (active === 0 && pending === 0)) return stop();
      bridge.publish(active, pending, runs, approvals, !started);
      started = true;
      return true;
    },
  };
}
