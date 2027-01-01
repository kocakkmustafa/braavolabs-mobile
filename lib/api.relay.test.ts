import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Same constraint as lib/api.offline.test.ts: api.ts's only import chain into
 * react-native is via ./i18n (Flow-typed source node can't parse), so mock it
 * to sever that edge. lib/companion.ts (api.ts's other new import) has zero
 * react-native/expo imports and needs no mock.
 */
vi.mock("./i18n", () => ({ t: (k: string) => k }));

import { api, setOfflineModeAccessor, OfflineBlockedError } from "./api";
import { approveCommand, killCommand, rejectCommand, steerCommand } from "./companion";

const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

describe("Relay companion api methods (Slice 3) — request shape", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchSpy);
    setOfflineModeAccessor(null);
  });

  afterEach(() => {
    setOfflineModeAccessor(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("listRelaySessions -> GET /relay/sessions with a bearer token", async () => {
    fetchSpy.mockImplementationOnce(async () => okJson({ sessions: [] }));
    await api.listRelaySessions("tok-1");
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toContain("/relay/sessions");
    expect(String(url)).not.toContain("/relay/sessions/"); // no trailing id segment
    expect(init.method ?? "GET").toBe("GET");
    expect(init.headers.Authorization).toBe("Bearer tok-1");
  });

  it("pollRelayEvents -> GET /relay/sessions/:id/events/poll?after=<after>", async () => {
    fetchSpy.mockImplementationOnce(async () => okJson({ events: [], lastSeq: 7, ended: false }));
    await api.pollRelayEvents("tok-1", "sess-42", 7);
    const [url] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toContain("/relay/sessions/sess-42/events/poll?after=7");
  });

  it("pollRelayEvents opts into panel-snapshot only when asked (plan 2.7)", async () => {
    fetchSpy.mockImplementation(async () => okJson({ events: [], lastSeq: 7, ended: false }));
    await api.pollRelayEvents("tok-1", "sess-42", 7, { include: ["panel-snapshot"] });
    await api.pollRelayEvents("tok-1", "sess-42", 7, { include: [] });
    expect(String(fetchSpy.mock.calls[0]![0])).toMatch(/\/events\/poll\?after=7&include=panel-snapshot$/);
    expect(String(fetchSpy.mock.calls[1]![0])).toMatch(/\/events\/poll\?after=7$/);
  });

  it("sendRelayCommand(steer) -> POST /relay/sessions/:id/commands with the steer body", async () => {
    await api.sendRelayCommand("tok-1", "sess-42", steerCommand("focus on the failing test"));
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toContain("/relay/sessions/sess-42/commands");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ type: "steer", message: "focus on the failing test" });
  });

  it("sendRelayCommand(approve) -> body {type:'approve', actionId}", async () => {
    await api.sendRelayCommand("tok-1", "sess-42", approveCommand("act-9"));
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse(init.body)).toEqual({ type: "approve", actionId: "act-9" });
  });

  it("sendRelayCommand(reject) -> body {type:'reject', actionId}", async () => {
    await api.sendRelayCommand("tok-1", "sess-42", rejectCommand("act-9"));
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse(init.body)).toEqual({ type: "reject", actionId: "act-9" });
  });

  it("sendRelayCommand(kill) -> body {type:'kill'}", async () => {
    await api.sendRelayCommand("tok-1", "sess-42", killCommand());
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(JSON.parse(init.body)).toEqual({ type: "kill" });
  });

  it("sendRelayCommand forwards forceCloud so withOfflineFallback's cloud-retry path works", async () => {
    await api.sendRelayCommand("tok-1", "sess-42", killCommand(), { forceCloud: true });
    expect(fetchSpy).toHaveBeenCalledOnce(); // forceCloud bypasses the offline gate below
  });
});

describe("Relay companion commands — offline routing (E8 choke-point)", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn(async () => okJson({}));
    vi.stubGlobal("fetch", fetchSpy);
    setOfflineModeAccessor(null);
  });

  afterEach(() => {
    setOfflineModeAccessor(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("offline ON: sendRelayCommand is BLOCKED (never egresses) — steer feeds text into a live agent loop, same as steerRun", async () => {
    setOfflineModeAccessor(() => true);
    await expect(
      api.sendRelayCommand("tok-1", "sess-42", steerCommand("hi")),
    ).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offline ON + forceCloud: bypasses the block for one call (the 'run in the cloud' override)", async () => {
    setOfflineModeAccessor(() => true);
    await api.sendRelayCommand("tok-1", "sess-42", steerCommand("hi"), { forceCloud: true });
    expect(fetchSpy).toHaveBeenCalledOnce();
    await expect(api.sendRelayCommand("tok-1", "sess-42", steerCommand("hi"))).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it.each([
    ["Stop", killCommand()], ["Stop with an id", { type: "kill" as const, commandId: "m-1" }], ["Deny", rejectCommand("act-9")],
  ])("offline ON: %s is never held back", async (_name, command) => {
    setOfflineModeAccessor(() => true);
    await api.sendRelayCommand("tok-1", "sess-42", command);
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchSpy.mock.calls[0]![1].body)).toEqual(command);
  });

  it.each([
    ["Allow", approveCommand("act-9")],
    ["an Allow named like a Stop", approveCommand("kill")],
    ["a message that says kill", steerCommand("kill")],
    ["a sealed frame", { type: "sealed" } as never],
    ["a sealed key", { type: "sealed-key" } as never],
    ["a kind this build does not know", { type: "KILL" } as never],
  ])("offline ON: %s is blocked", async (_name, command) => {
    setOfflineModeAccessor(() => true);
    await expect(api.sendRelayCommand("tok-1", "sess-42", command)).rejects.toBeInstanceOf(OfflineBlockedError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offline ON: listRelaySessions / pollRelayEvents are reads — always reach the cloud (infra)", async () => {
    setOfflineModeAccessor(() => true);
    fetchSpy.mockImplementation(async () => okJson({ sessions: [], events: [], lastSeq: 0, ended: false }));
    await api.listRelaySessions("tok-1");
    await api.pollRelayEvents("tok-1", "sess-42", 0);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("offline OFF: sendRelayCommand egresses normally (no block)", async () => {
    setOfflineModeAccessor(() => false);
    await api.sendRelayCommand("tok-1", "sess-42", steerCommand("hi"));
    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});
