import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./i18n", () => ({ t: (key: string) => key }));
import { api, ApiError, setApiRefreshHook } from "./api";
import { advanceBuilder } from "./companyBuilder";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const answer = (status: number, body: unknown, replayed = false) =>
  new Response(JSON.stringify(body), { status, headers: replayed ? { "Idempotency-Replayed": "true" } : {} });
const net = vi.fn();
const once = () => net.mock.calls.map(([url]) => new URL(String(url), "https://host.invalid").searchParams.get("once"));
const ask = (prompt: string) => api.cascade("t", prompt);

beforeEach(() => { vi.useFakeTimers(); net.mockReset(); vi.stubGlobal("fetch", net); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); setApiRefreshHook(null); });

describe("one press is paid once", () => {
  it("every request that costs money carries an id, others carry none; also without crypto in the engine", async () => {
    vi.stubGlobal("crypto", undefined);
    net.mockImplementation(async () => answer(200, { id: "r" }));
    await api.triggerRun("t", "p");
    await api.runOnComputer("t", "p", "c", "h");
    await api.explainRun("t", "r");
    await ask("q");
    await api.selectedCascade("t", "q", { provider: "OPENAI", model: "m" } as never).catch(() => null);
    await advanceBuilder("t", "a shop for tea", () => true).catch(() => null);
    expect(once()).toHaveLength(6);
    for (const id of once()) expect(id).toMatch(UUID);
    expect(new Set(once()).size).toBe(6);
    net.mockClear();
    await api.listApprovals("t");
    expect(once()).toEqual([null]);
  });

  it("the connection broke or the time ran out: the next press asks for the same work, a press after the answer is new", async () => {
    net.mockRejectedValueOnce(new TypeError("Network request failed")).mockImplementationOnce(() => new Promise(() => undefined))
      .mockImplementation(async () => answer(200, { answer: "42" }));
    await expect(ask("a")).rejects.toMatchObject({ status: 0 });
    const slow = ask("a").catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await slow).toMatchObject({ status: 0 });
    await ask("a");
    await ask("a");
    const ids = once();
    expect(new Set(ids.slice(0, 3)).size).toBe(1);
    expect(ids[3]).not.toBe(ids[0]);
  });

  it("a press that never arrived: the refusal the server wrote down for the next one ends the id, so a yes to the cost is a new request", async () => {
    const asked = new Response(JSON.stringify({ error: "Approve the cost", code: "cost-consent-required" }), { status: 409, headers: { "Idempotency-Replayed": "false" } });
    net.mockRejectedValueOnce(new TypeError("Network request failed")).mockResolvedValueOnce(asked).mockImplementation(async () => answer(200, {}));
    await expect(ask("unsent")).rejects.toThrow();
    await expect(ask("unsent")).rejects.toMatchObject({ status: 409 });
    await ask("unsent");
    const [first, again, next] = once();
    expect(again).toBe(first);
    expect(next).not.toBe(first);
  });

  it.each([408, 499])("a proxy that gave up waiting (%i) is no answer", async status => {
    net.mockResolvedValueOnce(answer(status, {})).mockImplementation(async () => answer(200, {}));
    await expect(ask("unsent")).rejects.toThrow();
    await ask("unsent");
    expect(new Set(once()).size).toBe(1);
  });

  it("a start whose answer was lost after the yes to its cost limit: pressed again, it is the same start", async () => {
    net.mockRejectedValueOnce(new TypeError("Network request failed")).mockImplementation(async () => answer(200, { id: "run" }, true));
    await expect(api.triggerRun("t", "p", {}, { costConsent: { quoteId: "q", upperBoundUsd: null } })).rejects.toThrow();
    await expect(api.triggerRun("t", "p", {})).resolves.toEqual({ id: "run" });
    expect(new Set(once()).size).toBe(1);
  });

  it("still running: asked again with the same id until the answer is there", async () => {
    net.mockResolvedValueOnce(answer(409, { error: "x", code: "REQUEST_RUNNING" })).mockResolvedValueOnce(answer(200, { answer: "42" }));
    const pending = ask("long");
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(pending).resolves.toEqual({ answer: "42" });
    expect(once()).toHaveLength(2);
    expect(new Set(once()).size).toBe(1);
  });

  it("after a lost answer a refusal from before the work keeps the id, the end of the work gives it up and is named", async () => {
    net.mockRejectedValueOnce(new TypeError("Network request failed")).mockResolvedValueOnce(answer(429, { error: "Too many" }))
      .mockResolvedValueOnce(answer(409, { error: "x", code: "REQUEST_OUTCOME_UNKNOWN" })).mockImplementation(async () => answer(200, {}));
    await expect(ask("k")).rejects.toThrow();
    await expect(ask("k")).rejects.toMatchObject({ status: 429 });
    const gone = await ask("k").catch((e: unknown) => e);
    expect(gone).toBeInstanceOf(ApiError);
    expect(gone).toMatchObject({ code: "REQUEST_OUTCOME_UNKNOWN" });
    await ask("k");
    const ids = once();
    expect(new Set(ids.slice(0, 3)).size).toBe(1);
    expect(ids[3]).not.toBe(ids[0]);
  });
});
