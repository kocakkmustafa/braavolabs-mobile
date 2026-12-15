import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { approvalActionLabel, homeApprovalCards, homeCardMode, homeDecideErrorKey, serverExpired } from "./decisionQueue";

// BRA-320 / BRA-322: pure model behind the home "Waiting for you" cards.
const NOW = Date.parse("2026-12-13T12:00:00Z");
const PAST = "2026-12-13T11:00:00Z";
const FUTURE = "2026-12-13T18:00:00Z";
const mk = (id: string, type?: string, extra: Record<string, unknown> = {}) => ({ id, type, ...extra });
const ids = (list: { approval: { id: string } }[]) => list.map((c) => c.approval.id);

describe("homeApprovalCards", () => {
  it("empty list gives empty result", () => {
    expect(homeApprovalCards([], NOW)).toEqual([]);
  });

  it("takes at most 3 by default and honours a custom limit", () => {
    const list = ["a", "b", "c", "d", "e"].map((id) => mk(id, "SPEND"));
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["a", "b", "c"]);
    expect(ids(homeApprovalCards(list, NOW, 2))).toEqual(["a", "b"]);
  });

  it("an actionable (decide/answer) approval is not pushed out by earlier unknown types", () => {
    const list = [mk("u1", "FUTURE_KIND"), mk("u2", "FUTURE_KIND"), mk("u3", "FUTURE_KIND"), mk("q", "INPUT"), mk("s", "SPEND")];
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["q", "s", "u1"]);
  });

  it("decide and answer keep their server order among themselves (stable)", () => {
    const list = [mk("s1", "SPEND"), mk("q1", "INPUT"), mk("s2", "HANDOFF")];
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["s1", "q1", "s2"]);
  });

  it("server-EXPIRED goes last, after unknown types, with the flag on or off", () => {
    const list = [mk("x2", "SPEND", { status: "EXPIRED" }), mk("u", "FUTURE_KIND"), mk("live", "SPEND")];
    for (const v2 of [true, false]) {
      const out = homeApprovalCards(list, NOW, 3);
      expect(ids(out)).toEqual(["live", "u", "x2"]);
      expect(out.map((c) => c.serverExpired)).toEqual([false, false, true]);
    }
  });

  it("clock-expired (past expiresAt, status not EXPIRED) keeps its place with the flag on or off: the phone clock closes nothing", () => {
    const list = [mk("x1", "SPEND", { expiresAt: PAST }), mk("u", "FUTURE_KIND"), mk("live", "SPEND", { expiresAt: FUTURE })];
    for (const v2 of [true, false]) {
      const out = homeApprovalCards(list, NOW, 3);
      expect(ids(out)).toEqual(["x1", "live", "u"]);
      expect(out.every((c) => !c.serverExpired)).toBe(true);
      expect(out[0].clockExpired).toBe(true);
    }
  });

  it("default is the safe one: a clock-only expiry stays live when v2 is not passed", () => {
    const list = [mk("x1", "SPEND", { expiresAt: PAST }), mk("u", "FUTURE_KIND")];
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["x1", "u"]);
  });

  it("an expired approval never takes a slot from a live one", () => {
    const list = [mk("x", "SPEND", { status: "EXPIRED" }), mk("a", "SPEND"), mk("b", "SPEND"), mk("c", "SPEND")];
    expect(ids(homeApprovalCards(list, NOW))).toEqual(["a", "b", "c"]);
  });

  it("carries the card kind; untyped is decide, unknown is open", () => {
    const out = homeApprovalCards([mk("a"), mk("b", "INPUT"), mk("c", "NOPE")], NOW);
    expect(out.map((c) => c.kind)).toEqual(["decide", "answer", "open"]);
  });
});

describe("homeCardMode (what buttons a card draws): flag x server-expired / clock-expired / live", () => {
  const cases: [string, boolean, boolean, boolean, string][] = [
    // [name, v2, serverExpired, clockExpired, mode for a decide card]
    ["v2 on, server expired", true, true, false, "open"],
    ["v2 on, clock expired (warns, server decides)", true, false, true, "decide"],
    ["v2 on, live", true, false, false, "decide"],
    ["v2 off, server expired", false, true, false, "open"],
    ["v2 off, clock expired (server decides)", false, false, true, "decide"],
    ["v2 off, live", false, false, false, "decide"],
  ];
  it.each(cases)("%s", (_n, v2, serverExpired, clockExpired, mode) => {
    expect(homeCardMode("decide", { v2, serverExpired, clockExpired })).toBe(mode);
    expect(homeCardMode("answer", { v2, serverExpired, clockExpired })).toBe(mode === "open" ? "open" : "answer");
    expect(homeCardMode("open", { v2, serverExpired, clockExpired })).toBe("open");
  });
  it("serverExpired reads only status EXPIRED", () => {
    expect(serverExpired({ status: "EXPIRED" })).toBe(true);
    expect(serverExpired({ status: "PENDING", expiresAt: PAST })).toBe(false);
    expect(serverExpired({})).toBe(false);
  });
});

describe("homeDecideErrorKey (409 text translation)", () => {
  const err = (status: number, message: string) => ({ status, message });
  it.each([
    ["Approval expired", "approvals.err.expired"],
    ["Approval already decided", "approvals.err.decided"],
    ["Approval was just decided by another admin", "approvals.err.decided"],
    ["Approval was closed by the system (the run was stopped or the approval expired)", "approvals.err.closed"],
    ["Run was stopped; the takeover was not started", "approvals.err.runStopped"],
  ])("%s", (message, key) => {
    expect(homeDecideErrorKey(err(409, message))).toBe(key);
  });
  it("unknown 409, other status, non-error give null (caller falls back to dashboard.decideFailed)", () => {
    expect(homeDecideErrorKey(err(409, "Something new"))).toBeNull();
    expect(homeDecideErrorKey(err(500, "Approval expired"))).toBeNull();
    expect(homeDecideErrorKey(null)).toBeNull();
  });
  it("works with no flag at all: the keys exist in all 14 dictionaries and differ from English", () => {
    const KEYS = ["approvals.err.expired", "approvals.err.decided", "approvals.err.closed", "approvals.err.runStopped", "approvals.expired", "dashboard.decideFailed"];
    const parse = (src: string): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const m of src.matchAll(/^\s*"([^"]+)":\s*"((?:[^"\\]|\\.)*)",?\s*$/gm)) out[m[1]] = m[2];
      return out;
    };
    const i18n = readFileSync(resolve(__dirname, "i18n.ts"), "utf8");
    const dicts: Record<string, Record<string, string>> = {};
    const parts = i18n.split(/^const ([A-Z_]+): Dict = \{/m);
    for (let i = 1; i < parts.length; i += 2) dicts[parts[i]] = parse(parts[i + 1].split(/^\};/m)[0]);
    for (const f of readdirSync(resolve(__dirname, "locales")).filter((f) => f.endsWith(".ts"))) dicts[f] = parse(readFileSync(resolve(__dirname, "locales", f), "utf8"));
    expect(Object.keys(dicts).length).toBe(14);
    const en = dicts.EN;
    for (const [name, dict] of Object.entries(dicts)) {
      for (const k of KEYS) {
        expect(Object.hasOwn(dict, k), name + " " + k).toBe(true);
        if (name !== "EN") expect(dict[k], name + " " + k).not.toBe(en[k]);
      }
    }
  });
});

describe("approvalActionLabel", () => {
  it("joins action and approval title", () => {
    expect(approvalActionLabel("Approve", "Buy domain")).toBe("Approve: Buy domain");
  });
  it("trims and falls back to the action alone for an empty title", () => {
    expect(approvalActionLabel("Approve", "  Buy domain ")).toBe("Approve: Buy domain");
    expect(approvalActionLabel("Approve", "")).toBe("Approve");
    expect(approvalActionLabel("Approve", null)).toBe("Approve");
  });
});
