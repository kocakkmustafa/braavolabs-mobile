// Requires a clean native build with the lock status plugin enabled as well.
export const LOCK_STATUS = false;
export const SHORTCUT_STATUS = false;
export const WATCH_STATUS = false;

export type LockSample = { active: number; pending: number; started: number };
export type LockBridge = {
  publishChecked(active: number, pending: number, activeLabel: string, pendingLabel: string, start: boolean, result: (ok: boolean) => void): void;
  clear(): void;
};

export function createLockFeed(bridge: LockBridge, current: () => boolean, notify: (state: "active" | "denied") => void, destination: "lock" | "watch" | "shortcut" = "lock") {
  let waiting = false;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function deadline() {
    const version = ++revision;
    clearTimeout(timer);
    timer = setTimeout(() => finish(version, false), 25_000);
    return version;
  }
  function finish(version: number, confirmed: boolean) {
    if (version !== revision) return;
    waiting = false;
    revision++;
    clearTimeout(timer);
    if (confirmed === true && current()) notify("active");
    else {
      stop();
      notify("denied");
    }
  }
  let enabledAt: number | null = null;
  let started = false;
  function stop() {
    waiting = false;
    revision++;
    clearTimeout(timer);
    enabledAt = null;
    started = false;
    bridge.clear();
    return false;
  }
  return {
    stop,
    enable(now: number) {
      if (!current()) return false;
      deadline();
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
          (destination === "lock" && active === 0 && pending === 0)) return stop();
      if (waiting) return true;
      waiting = true;
      const version = deadline();
      const start = !started;
      started = true;
      try {
        const done = (ok: boolean) => finish(version, ok);
        if (destination === "shortcut") bridge.publishChecked(0, pending, "", "", start, done);
        else bridge.publishChecked(active, pending, runs, approvals, start, done);
      } catch {
        finish(version, false);
      }
      return true;
    },
  };
}
