// Build switches. app.config.js reads the same names and adds the native parts, so a clean native build is needed.
export const LOCK_STATUS = process.env.EXPO_PUBLIC_LOCK_STATUS === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";
export const SHORTCUT_STATUS = false;

export type LockSample = { active: number; pending: number; started: number };
/** A read without an answer (the connection broke, took too long or cut the answer off), not one that was refused. A new object each time. */
export type LockUnanswered = { unanswered: true };
export type LockBridge = {
  /** null: the app was already leaving the front; what is shown stayed as it is. */
  publishChecked(active: number, pending: number, activeLabel: string, pendingLabel: string, start: boolean, result: (ok: boolean | null) => void): void;
  /** null: not now (the app is in front, or iOS gives no time). "": there is no display any more, or it is not allowed. */
  beginRefreshV1?(result: (ticket: string | null) => void): void;
  refreshV1?(ticket: string, active: number, pending: number, result: (ok: boolean | null) => void): void;
  cancelRefreshV1?(): void;
  /** Calls back once when a push reaches the app in the background. A new call replaces the last one; `clear` forgets it. */
  waitForWakeV1?(result: () => void): void;
  clear(): void;
};

export function createLockFeed(bridge: LockBridge, current: () => boolean, notify: (state: "active" | "denied" | "off") => void, destination: "lock" | "shortcut" = "lock",
  /** Still the same person and screen, only the app is on its way out of the front: what is shown stays. */
  leaving: () => boolean = () => false) {
  let waiting = false;
  /** A display was confirmed and not ended since. */
  let shown = false;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function deadline() {
    const version = ++revision;
    clearTimeout(timer);
    timer = setTimeout(() => finish(version, leaving() ? null : false), 25_000);
    return version;
  }
  /** null: nobody can say now. What was confirmed before stays, and turns into a dash by itself 45 seconds after it was sent. */
  function finish(version: number, confirmed: boolean | null) {
    if (version !== revision) return;
    waiting = false;
    revision++;
    clearTimeout(timer);
    const next = again;
    again = undefined;
    const here = current();
    if ((confirmed === true || (confirmed === null && shown)) && (here || leaving())) {
      shown = true;
      notify("active");
      if (!here) next?.(); // The app left while this was on its way: the read that waited for it.
    }
    else {
      stop("not confirmed");
      notify("denied");
    }
  }
  let enabledAt: number | null = null;
  let started = false;
  let request: AbortController | undefined;
  // A push during a running read: that read may have missed what the push is about.
  let again: (() => void) | undefined;
  function cancelRefresh() {
    again = undefined;
    if (!request) return;
    request.abort();
    request = undefined;
    revision++;
    clearTimeout(timer);
    bridge.cancelRefreshV1?.();
  }
  /** Every end of the display goes through here. `why` holds no number and no name, and only a development build says it. */
  function stop(why = "stopped") {
    if (started && (globalThis as { __DEV__?: boolean }).__DEV__) console.info(`[lock status] ended: ${why}`);
    shown = false;
    again = undefined;
    request?.abort();
    request = undefined;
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
    cancelRefresh,
    // A push that reaches the app in the background is only the signal to read again: nothing in it is used.
    onWake(run: () => void) {
      if (destination !== "lock" || !started || !bridge.waitForWakeV1) return;
      bridge.waitForWakeV1(run);
    },
    // `read` answers null when nothing could be read now (no connection, no answer in time, the sign-in ran out): the old
    // numbers turn into a dash by themselves. It throws when the answer was a refusal or not usable: that ends the display.
    // Only a confirmed foreground activity can receive a refresh: one on the way to the background, one for each push there.
    background(eligible: () => boolean, read: (signal: AbortSignal) => Promise<Pick<LockSample, "active" | "pending"> | null>) {
      if (request || (waiting && destination === "lock")) { again = () => this.background(eligible, read); return; }
      if (destination !== "lock" || !started || waiting || !eligible() ||
          !bridge.beginRefreshV1 || !bridge.refreshV1 || !bridge.cancelRefreshV1) return;
      const controller = new AbortController();
      request = controller;
      const version = ++revision;
      const start = Date.now();
      /** false: another person or screen. null: too late to be shown as new. */
      const valid = () => version !== revision || !eligible() ? false : Date.now() >= start && Date.now() - start < 15_000 ? true : null;
      function complete(ok: boolean | null, why = "refresh refused") {
        if (version !== revision) return;
        if (ok === null || (ok === true && valid() !== false)) {
          const next = again;
          cancelRefresh();
          next?.();
        }
        else { stop(why); notify("denied"); }
      }
      timer = setTimeout(() => complete(null), 15_000);
      try {
        bridge.beginRefreshV1(async ticket => {
          try {
            if (ticket === null) return complete(null);
            if (!ticket) return complete(false, "no display");
            if (valid() === false) return complete(false, "another screen");
            const numbers = await read(controller.signal);
            const now = valid();
            if (now === false) return complete(false, "another screen");
            if (!numbers || now === null) return complete(null);
            const { active, pending } = numbers;
            if (!Number.isSafeInteger(active) || active < 0 ||
                !Number.isSafeInteger(pending) || pending < 0) return complete(false, "numbers not usable");
            if (!active && !pending) { stop("nothing runs or waits"); notify("off"); return; }
            bridge.refreshV1!(ticket, active, pending, ok => complete(ok));
          } catch { complete(false, "read refused"); }
        });
      } catch { complete(false, "no native part"); }
    },
    enable(now: number) {
      if (!current()) return false;
      deadline();
      enabledAt = now;
      started = false;
      return true;
    },
    update(sample: LockSample | LockUnanswered | null, now: number, runs: string, approvals: string) {
      if (enabledAt === null) return false;
      // Numbers that come while the app is leaving are not shown; the read in the background brings newer ones. A read that
      // got no answer then says nothing about them either: the next one decides, and 45 seconds after they were sent the
      // display itself turns them into a dash, so they never stand there as current. A refused or unusable read ends it.
      if (sample && started && !current() && leaving()) {
        const nothing = destination === "lock" && !("unanswered" in sample) && sample.started >= enabledAt && sample.active === 0 && sample.pending === 0;
        return nothing ? stop("nothing runs or waits") : true;
      }
      if (!sample || "unanswered" in sample || !current()) return stop(!sample ? "read refused" : current() ? "no connection in front" : "another screen");
      const { active, pending, started: at } = sample;
      if (at < enabledAt) return true; // An in-flight fetch predates opt-in.
      if (!Number.isSafeInteger(at) || at > now || now - at > 15_000 ||
          !Number.isSafeInteger(active) || active < 0 || !Number.isSafeInteger(pending) || pending < 0 ||
          (destination === "lock" && active === 0 && pending === 0)) return stop("nothing to show");
      if (waiting) return true;
      cancelRefresh();
      waiting = true;
      const version = deadline();
      const start = !started;
      started = true;
      try {
        const done = (ok: boolean | null) => finish(version, ok);
        if (destination === "shortcut") bridge.publishChecked(0, pending, "", "", start, done);
        else bridge.publishChecked(active, pending, runs, approvals, start, done);
      } catch {
        finish(version, false);
      }
      return true;
    },
  };
}
