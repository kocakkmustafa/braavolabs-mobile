import { describe, expect, it } from "vitest";
import {
  canEditDigest, classifyDigestError, parseCeilingInput, readDigestState, saveDigest,
  type DigestAsk, type DigestPort,
} from "./digestControl";

const err = (status: number, message: string, code?: string) => Object.assign(new Error(message), { status, code });
const cfg = (config: unknown) => ({ config });

describe("roles", () => {
  it("only owner and admin edit", () => {
    for (const r of ["OWNER", "ADMIN", "admin"]) expect(canEditDigest(r)).toBe(true);
    for (const r of ["MEMBER", "VIEWER", "", null, undefined, 3]) expect(canEditDigest(r)).toBe(false);
  });
});

describe("readDigestState (odd stored data never throws)", () => {
  it("reads the documented markers", () => {
    expect(readDigestState(cfg({}))).toEqual({ kind: "off" });
    expect(readDigestState(cfg({ digest: true }))).toEqual({ kind: "on", maxCostUsd: null });
    expect(readDigestState(cfg({ digest: {} }))).toEqual({ kind: "on", maxCostUsd: null });
    expect(readDigestState(cfg({ digest: { maxCostUsd: 12.5 } }))).toEqual({ kind: "on", maxCostUsd: 12.5 });
    expect(readDigestState(cfg({ digest: { maxCostUsd: "3.25" } }))).toEqual({ kind: "on", maxCostUsd: 3.25 });
    expect(readDigestState(cfg({ digest: false }))).toEqual({ kind: "off" });
  });
  it("odd data", () => {
    expect(readDigestState(cfg("a string"))).toEqual({ kind: "off" });
    expect(readDigestState(cfg(null))).toEqual({ kind: "off" });
    expect(readDigestState(cfg([]))).toEqual({ kind: "off" });
    expect(readDigestState({})).toEqual({ kind: "unknown" });
    expect(readDigestState(null)).toEqual({ kind: "unknown" });
    for (const digest of ["yes", 5, [], { other: 1 }, { maxCostUsd: -1 }, { maxCostUsd: 1.234 }, { maxCostUsd: 2_000_000 }, { maxCostUsd: "x" }, { maxCostUsd: true }])
      expect(readDigestState(cfg({ digest }))).toEqual({ kind: "unreadable" });
  });
});

describe("parseCeilingInput", () => {
  it("empty is none, amounts are bounded", () => {
    expect(parseCeilingInput("")).toBeNull();
    expect(parseCeilingInput(" 5 ")).toBe(5);
    expect(parseCeilingInput("12,50")).toBe(12.5);
    expect(parseCeilingInput("0")).toBe(0);
    expect(parseCeilingInput("1000000")).toBe(1_000_000);
    for (const bad of ["1000001", "-1", "1.234", "abc", "1e3", "5 0"]) expect(parseCeilingInput(bad)).toBe("invalid");
  });
});

describe("each refusal in plain words", () => {
  it.each([
    [err(400, "A digest can run at most once a day. Choose a schedule with one time of day.", "digest_schedule_too_frequent"), "digest.err.tooFrequent"],
    [err(400, "maxCostUsd must be null or a number between 0 and 1000000 with at most 2 decimals"), "digest.err.ceiling"],
    [err(400, "maxCostUsd needs enabled: true"), "digest.err.ceiling"],
    [err(409, "The stored digest settings are invalid; send maxCostUsd (null for no limit)"), "digest.err.ceiling"],
    [err(409, "A digest with a cost limit cannot use a manager agent while the provider spend cap is off"), "digest.err.managerLock"],
    [err(403, "Insufficient permissions"), "digest.err.forbidden"],
    [err(409, "Only a scheduled pipeline can be a digest"), "digest.err.notScheduled"],
    [err(409, "A playbook cannot be a digest"), "digest.err.playbook"],
    [err(409, "The company's digests changed at the same time, or it has too many pipelines to check"), "digest.err.busy"],
    [err(404, "Pipeline not found"), "digest.err.notFound"],
    [err(418, "teapot"), "digest.err.generic"],
  ])("%#", (e, key) => expect(classifyDigestError(e)).toEqual({ kind: "refused", key }));
  it("404 without the pipeline text is a server without the route; lost answers are unclear", () => {
    expect(classifyDigestError(err(404, "Not found"))).toEqual({ kind: "noRoute" });
    expect(classifyDigestError(err(404, "API error: 404"))).toEqual({ kind: "noRoute" });
    for (const e of [err(0, "network"), err(500, "boom"), err(503, "x"), err(408, "t"), "weird", null, new Error("no status")])
      expect(classifyDigestError(e)).toEqual({ kind: "unclear" });
  });
});

function port(over: { patch?: () => Promise<unknown>; read?: () => Promise<unknown> }): DigestPort & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    patch: async () => { calls.push("patch"); return over.patch ? over.patch() : undefined; },
    read: (async () => { calls.push("read"); return over.read ? over.read() : cfg({}); }) as DigestPort["read"],
  };
}
const on = (n: number | null): DigestAsk => ({ enabled: true, maxCostUsd: n });
const ok = (id: string, enabled: boolean, maxCostUsd: number | null) => ({ id, digest: { enabled, maxCostUsd } });

describe("saveDigest", () => {
  it("saved only when the answer is clear and the read-back agrees; state is the read one", async () => {
    const p = port({ patch: async () => ok("p1", true, 5), read: async () => cfg({ digest: { maxCostUsd: 5 } }) });
    expect(await saveDigest(p, "p1", on(5))).toEqual({ kind: "saved", state: { kind: "on", maxCostUsd: 5 } });
    expect(p.calls).toEqual(["patch", "read"]);
  });
  it("turning off", async () => {
    const p = port({ patch: async () => ok("p1", false, null), read: async () => cfg({}) });
    expect(await saveDigest(p, "p1", { enabled: false, maxCostUsd: null })).toEqual({ kind: "saved", state: { kind: "off" } });
  });
  it("read-back differs from what was typed: shows the server value, not saved", async () => {
    const p = port({ patch: async () => ok("p1", true, 5), read: async () => cfg({ digest: { maxCostUsd: 7 } }) });
    expect(await saveDigest(p, "p1", on(5))).toEqual({ kind: "unsure", reason: "differs", state: { kind: "on", maxCostUsd: 7 } });
  });
  it("read-back fails or has no config: unsure", async () => {
    expect(await saveDigest(port({ patch: async () => ok("p1", true, null), read: async () => { throw err(0, "x"); } }), "p1", on(null)))
      .toEqual({ kind: "unsure", reason: "readback", state: null });
    expect(await saveDigest(port({ patch: async () => ok("p1", true, null), read: async () => ({}) }), "p1", on(null)))
      .toEqual({ kind: "unsure", reason: "readback", state: null });
  });
  it("unclear 200 bodies are never saved", async () => {
    for (const body of [undefined, null, {}, "ok", { success: true }, ok("other", true, 5), ok("p1", false, null), ok("p1", true, 9)]) {
      const r = await saveDigest(port({ patch: async () => body, read: async () => cfg({ digest: { maxCostUsd: 5 } }) }), "p1", on(5));
      expect(r.kind).toBe("unsure");
    }
  });
  it("a lost answer is unsure even when the read-back agrees", async () => {
    const p = port({ patch: async () => { throw err(0, "network"); }, read: async () => cfg({ digest: { maxCostUsd: 5 } }) });
    expect(await saveDigest(p, "p1", on(5))).toEqual({ kind: "unsure", reason: "unclear", state: { kind: "on", maxCostUsd: 5 } });
    const p2 = port({ patch: async () => { throw err(502, "bad gateway"); }, read: async () => { throw err(0, "x"); } });
    expect(await saveDigest(p2, "p1", on(5))).toEqual({ kind: "unsure", reason: "unclear", state: null });
  });
  it("a refusal shows the plain refusal plus the server state; nothing says saved", async () => {
    const p = port({ patch: async () => { throw err(400, "x", "digest_schedule_too_frequent"); }, read: async () => cfg({}) });
    expect(await saveDigest(p, "p1", on(null))).toEqual({ kind: "refused", key: "digest.err.tooFrequent", state: { kind: "off" } });
  });
  it("404 (no route) is reported without a read-back", async () => {
    const p = port({ patch: async () => { throw err(404, "Not found"); } });
    expect(await saveDigest(p, "p1", on(null))).toEqual({ kind: "noRoute" });
    expect(p.calls).toEqual(["patch"]);
  });
});

import { isStaleRead } from "./digestControl";
describe("refresh order against a save", () => {
  it("a refresh that started before the save ended is refused, a later one is taken", () => {
    const saveEnd = 1000;
    expect(isStaleRead(900, saveEnd)).toBe(true);   // read old config, arrives after the read-back
    expect(isStaleRead(1000, saveEnd)).toBe(true);  // same millisecond: not trusted
    expect(isStaleRead(1001, saveEnd)).toBe(false);
    expect(isStaleRead(5, 0)).toBe(false);          // no save yet
  });
});
