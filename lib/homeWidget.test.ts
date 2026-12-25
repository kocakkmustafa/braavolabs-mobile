import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const remote = vi.hoisted(() => ({ fetch: vi.fn(), session: { token: "synthetic" as string | null } }));
vi.mock("./store", () => ({ getAuthSessionSnapshot: () => remote.session }));
vi.mock("./api", () => ({
  apiFetch: remote.fetch,
  ApiError: class extends Error { constructor(readonly status: number) { super("refused"); } },
}));
import { ApiError } from "./api";
import { createHomeWidget, HOME_WIDGET, readPending } from "./homeWidget";

const refused = (status: number) => new (ApiError as unknown as new (status: number) => Error)(status);
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function fixture(stored: string | null = null) {
  const kept = { value: stored };
  const state = { owner: "ada" as string | null, shown: null as number | null, why: null as string | null, tickets: 0, open: new Set<string>(), time: true, box: true };
  let push: (() => void) | undefined;
  const bridge = {
    beginV1: vi.fn((result: (ticket: string) => void) => {
      if (!state.time) return result("");
      const ticket = `t${++state.tickets}`;
      state.open.add(ticket);
      result(ticket);
    }),
    publishV1: vi.fn((ticket: string, pending: number, result: (ok: boolean) => void) => {
      const ok = state.box && state.open.has(ticket);
      if (ok) { state.shown = pending; state.why = null; }
      result(ok);
    }),
    endV1: vi.fn((ticket: string) => { state.open.delete(ticket); }),
    waitForWakeV1: vi.fn((result: () => void) => { push = result; }),
    offlineV1: vi.fn((ticket: string) => { if (state.open.has(ticket)) state.why = "offline"; }),
    languageV1: vi.fn(),
    clearV1: vi.fn((why: string) => { state.shown = null; state.why = why; state.open.clear(); push = undefined; }),
  };
  const storage = {
    getItem: vi.fn(async () => kept.value),
    setItem: vi.fn(async (_: string, value: string) => { kept.value = value; }),
    removeItem: vi.fn(async () => { kept.value = null; }),
  };
  const read = vi.fn<(signal: AbortSignal) => Promise<number | null>>(async () => 3);
  const seen: string[] = [];
  const widget = createHomeWidget({ bridge, storage, owner: () => state.owner, away: () => state.owner ? "off" : "signedOut", read, notify: next => seen.push(next) });
  return { widget, bridge, storage, read, seen, state, kept, wake: () => { const call = push; push = undefined; call?.(); return !!call; } };
}
/** Answers that are given by hand, in the order of the questions. */
function byHand(read: ReturnType<typeof fixture>["read"]) {
  const answers: ((value: number | null) => void)[] = [];
  read.mockImplementation(() => new Promise(done => { answers.push(done); }));
  return answers;
}

describe("MOB-11 home screen widget", () => {
  it("is off in a plain build and reads nothing until the person turns it on", async () => {
    expect(HOME_WIDGET).toBe(false);
    const { widget, read, seen, wake, bridge } = fixture();
    await widget.start();
    await widget.refresh();
    expect(wake()).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(bridge.beginV1).not.toHaveBeenCalled();
    expect(seen).toEqual(["off"]);
  });

  it("turning it on shows the number first and then keeps the choice", async () => {
    const { widget, state, kept, seen } = fixture();
    await widget.set(true);
    expect(state.shown).toBe(3);
    expect(kept.value).toBe("ada");
    expect(seen).toEqual(["pending", "on"]);
    expect(state.open.size).toBe(0);
  });

  it.each([
    ["the number is not known", (f: ReturnType<typeof fixture>) => { f.read.mockResolvedValue(null); }],
    ["the network fails", (f: ReturnType<typeof fixture>) => { f.read.mockRejectedValue(new Error("offline")); }],
    ["the number is no count", (f: ReturnType<typeof fixture>) => { f.read.mockResolvedValue(-1); }],
    ["the system gives no time", (f: ReturnType<typeof fixture>) => { f.state.time = false; }],
    ["the shared box is missing", (f: ReturnType<typeof fixture>) => { f.state.box = false; }],
    ["the choice cannot be kept", (f: ReturnType<typeof fixture>) => { f.storage.setItem.mockRejectedValue(new Error("locked")); }],
  ])("says so and stays off when %s", async (_, breaks) => {
    const f = fixture();
    breaks(f);
    await f.widget.set(true);
    expect(f.seen).toEqual(["pending", "failed"]);
    expect(f.state.shown).toBeNull();
    expect(f.kept.value).toBeNull();
    expect(f.wake()).toBe(false);
  });

  it("a new start of the app keeps the number while it reads the next one", async () => {
    const { widget, state, seen, bridge, read } = fixture("ada");
    state.shown = 7;
    const answers = byHand(read);
    await widget.start();
    expect(seen).toEqual(["off", "on"]);
    expect(state.shown).toBe(7);
    expect(bridge.clearV1).not.toHaveBeenCalled();
    answers[0](2);
    await flush();
    expect(state.shown).toBe(2);
  });

  it.each([["another account", "bob", "off"], ["nobody", null, "signedOut"]])("the number of the last account goes away when %s is signed in", async (_, owner, why) => {
    const { widget, state, kept, seen, read } = fixture("ada");
    state.shown = 7;
    state.owner = owner;
    await widget.start();
    expect(state.shown).toBeNull();
    expect(state.why).toBe(why);
    expect(kept.value).toBeNull();
    expect(seen).toEqual(["off"]);
    expect(read).not.toHaveBeenCalled();
  });

  it("takes the number away at once when another account comes while the first choice is still being read", async () => {
    const { widget, state, storage } = fixture("ada");
    state.shown = 7;
    storage.getItem.mockReturnValue(new Promise(() => {}));
    void widget.start();
    await flush();
    expect(state.shown).toBe(7);
    state.owner = "bob";
    void widget.start();
    expect(state.shown).toBeNull();
  });

  it("takes the number away when the stored choice cannot be read", async () => {
    const { widget, state, storage } = fixture("ada");
    state.shown = 7;
    storage.getItem.mockRejectedValue(new Error("locked"));
    await widget.start();
    expect(state.shown).toBeNull();
  });

  it("an answer that comes after the sign-out is not shown", async () => {
    const { widget, state, read, kept } = fixture("ada");
    const answers = byHand(read);
    await widget.start();
    state.owner = null;
    answers[0](9);
    await flush();
    expect(state.shown).toBeNull();
    await widget.refresh();
    await flush();
    expect(kept.value).toBeNull();
  });

  it("switching off during a reading wins, also over the storage", async () => {
    const { widget, state, read, kept, seen } = fixture();
    const answers = byHand(read);
    const on = widget.set(true);
    const off = widget.set(false);
    answers[0](4);
    await Promise.all([on, off]);
    expect(state.shown).toBeNull();
    expect(kept.value).toBeNull();
    expect(seen).toEqual(["pending", "off"]);
  });

  it("switching off while the choice is being kept leaves nothing behind", async () => {
    const { widget, storage, kept, seen } = fixture();
    let finish = () => {};
    storage.setItem.mockImplementation((_, value) => new Promise<void>(done => { finish = () => { kept.value = value; done(); }; }));
    const on = widget.set(true);
    await flush();
    expect(storage.setItem).toHaveBeenCalled();
    const off = widget.set(false);
    finish();
    await Promise.all([on, off]);
    expect(kept.value).toBeNull();
    expect(seen.at(-1)).toBe("off");
  });

  it("every push is one more reading, and one during a reading is not lost", async () => {
    const { widget, state, read, wake } = fixture("ada");
    const answers = byHand(read);
    await widget.start();
    expect(wake()).toBe(true);
    expect(wake()).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    answers[0](1);
    await flush();
    expect(read).toHaveBeenCalledTimes(2);
    answers[1](2);
    await flush();
    expect(state.shown).toBe(2);
    expect(read).toHaveBeenCalledTimes(2);
    expect(wake()).toBe(true);
    await flush();
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("a failed reading keeps the old number; a refusal by the server takes it away and still listens", async () => {
    const { widget, state, read, wake } = fixture("ada");
    await widget.start();
    await flush();
    expect(state.shown).toBe(3);
    read.mockRejectedValueOnce(refused(500));
    await widget.refresh();
    expect([state.shown, state.why]).toEqual([3, null]);
    read.mockRejectedValueOnce(refused(0));
    await widget.refresh();
    expect([state.shown, state.why]).toEqual([3, "offline"]);
    await widget.refresh();
    expect([state.shown, state.why]).toEqual([3, null]);
    read.mockRejectedValueOnce(refused(403));
    await widget.refresh();
    expect([state.shown, state.why]).toEqual([null, "refused"]);
    expect(wake()).toBe(true);
    await flush();
    expect(state.shown).toBe(3);
  });

  it("a sign-in that ran out or was ended elsewhere takes the number away at the next reading, and still listens", async () => {
    const { widget, state, read, wake, kept } = fixture("ada");
    await widget.start();
    await flush();
    expect(state.shown).toBe(3);
    read.mockRejectedValueOnce(refused(401));
    expect(wake()).toBe(true);
    await flush();
    expect([state.shown, state.why]).toEqual([null, "old"]);
    // Whether it only ran out is for the app in front to find out: the choice stays.
    expect(kept.value).toBe("ada");
    expect(wake()).toBe(true);
    await flush();
    expect(state.shown).toBe(3);
  });

  it("a change of the account takes the number away at once, also while nothing is drawn", async () => {
    const { widget, state, bridge, seen, wake } = fixture("ada");
    await widget.start();
    await flush();
    // The error screen stands in the place of the app: the reading stops, the number stays with its time.
    widget.stop();
    widget.check();
    expect(state.shown).toBe(3);
    state.owner = null;
    widget.check();
    expect([state.shown, state.why, seen.at(-1), wake()]).toEqual([null, "signedOut", "off", false]);
    const clears = bridge.clearV1.mock.calls.length;
    widget.check();
    expect(bridge.clearV1).toHaveBeenCalledTimes(clears);
  });

  it("a choice that cannot be removed does not turn the widget on again at the next start", async () => {
    const { widget, state, storage, kept, seen } = fixture("ada");
    await widget.start();
    await flush();
    storage.removeItem.mockRejectedValue(new Error("synthetic"));
    await widget.set(false);
    expect(kept.value).toBe("");
    await widget.start();
    await flush();
    expect([state.shown, seen.at(-1)]).toEqual([null, "off"]);
  });

  it("a refusal or a lost connection that comes after the sign-out changes nothing", async () => {
    for (const status of [0, 401, 403]) {
      const { widget, state, read } = fixture("ada");
      let fail = (_: Error) => {};
      read.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
      await widget.start();
      state.owner = null;
      await widget.start();
      fail(refused(status));
      await flush();
      expect([state.shown, state.why]).toEqual([null, "signedOut"]);
    }
  });

  it("a reading ends after 15 seconds, gives its time back and publishes nothing later", async () => {
    vi.useFakeTimers();
    try {
      const { widget, state, read } = fixture("ada");
      const answers = byHand(read);
      await widget.start();
      expect(state.open.size).toBe(1);
      vi.advanceTimersByTime(15_000);
      expect(state.open.size).toBe(0);
      expect(read.mock.calls[0][0].aborted).toBe(true);
      answers[0](5);
      await flush();
      expect(state.shown).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

describe("the number itself", () => {
  const row = (n: number, more = {}) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, status: "PENDING", ...more });
  let list: unknown;
  let cut: string | null;
  beforeEach(() => {
    remote.session.token = "synthetic";
    list = [row(1), row(2)];
    cut = null;
    remote.fetch.mockReset().mockImplementation(async (path: string, options: any) => {
      if (path === "/dashboard/health") return { pendingApprovals: 5 };
      options.onResponseHeaders({ get: () => cut });
      return list;
    });
  });
  afterEach(() => { remote.session.token = null; });
  const read = () => readPending(new AbortController().signal);

  it("is never more than the list accounts for, and is read without renewing the sign-in", async () => {
    expect(await read()).toBe(2);
    list = [row(1), row(2, { expiresAt: "2020-01-01T00:00:00Z" })];
    expect(await read()).toBe(1);
    for (const [, options] of remote.fetch.mock.calls) {
      expect(options).toMatchObject({ skipAuthRefresh: true, cache: "no-store", redirect: "error", expectedStatus: 200 });
    }
  });

  it("is not known for a cut or strange list or without a sign-in; a refusal keeps its number", async () => {
    cut = "1";
    expect(await read()).toBeNull();
    cut = null;
    list = [row(1, { status: "APPROVED" })];
    expect(await read()).toBeNull();
    for (const status of [0, 401, 403, 500]) {
      remote.fetch.mockRejectedValue(refused(status));
      await expect(read()).rejects.toMatchObject({ status });
    }
    remote.fetch.mockClear();
    remote.session.token = null;
    expect(await read()).toBeNull();
    expect(remote.fetch).not.toHaveBeenCalled();
  });
});
