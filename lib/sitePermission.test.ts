import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, setAuthSessionAccessor } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { readPairedChange } from "./pairedReview";
import { parseSitePermission, SITE_PERMISSION_COPY_FOR_TESTS, SITE_PERMISSION_TOOL, sitePermissionCopy } from "./sitePermission";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));

// Synthetic values only. The input is the platform's phonePermissionAction (ONY-06 d).
const actionId = "e189dfc2-da00-4475-ba9f-34776bcc77e4";
const approvalRunId = "pex_run_1";
const bound = { tenantId: "t1", userId: "u1", companyId: "c1", approvalRunId };
const input = () => ({
  op: "allow-site", approvalId: "ap_1",
  authority: { tenantId: "t1", userId: "u1", companyId: "c1", agentId: "ag1", runId: "run_1", planVersion: 1, role: "ADMIN",
    authorizationRevision: "a".repeat(64), policyRevision: "7", toolName: "browser.read", origin: "https://example.org",
    baseline: "inherit", restriction: "inherit", mode: "auto", costMicros: 0, thresholdMicros: 1 },
  choice: { duration: "task", surface: "phone", actionHash: "v1:" + "4".repeat(64), expiresAt: Date.now() + 3_600_000 },
});

describe("parseSitePermission", () => {
  it("reads the site and the duration", () => {
    expect(parseSitePermission(input(), bound)).toEqual({ origin: "https://example.org", duration: "task" });
    const once = input();
    once.choice.duration = "once";
    expect(parseSitePermission(once, bound)).toBeNull(); // an hour is more than "one time"
    once.choice.expiresAt = Date.now() + 300_000;
    expect(parseSitePermission(once, bound)?.duration).toBe("once");
  });
  it.each([
    ["always", (i: any) => { i.choice.duration = "always"; }],
    ["another surface", (i: any) => { i.choice.surface = "desktop"; }],
    ["an ended permission", (i: any) => { i.choice.expiresAt = Date.now() - 1; }],
    ["more than the 24 hours it says", (i: any) => { i.choice.expiresAt = Date.now() + 25 * 3_600_000; }],
    ["another op", (i: any) => { i.op = "execute"; }],
    ["a paired approval as the question", (i: any) => { i.approvalId = "p16_x"; }],
    ["another user", (i: any) => { i.authority.userId = "u2"; }],
    ["another tenant", (i: any) => { i.authority.tenantId = "t2"; }],
    ["another company", (i: any) => { i.authority.companyId = "c2"; }],
    ["the approval run as the task", (i: any) => { i.authority.runId = approvalRunId; }],
    ["another tool", (i: any) => { i.authority.toolName = "browser.click"; }],
    ["a cost", (i: any) => { i.authority.costMicros = 1; }],
    ["a denied policy", (i: any) => { i.authority.baseline = "deny"; }],
    ["an extra key", (i: any) => { i.authority.note = "x"; }],
    ["a missing key", (i: any) => { delete i.choice.actionHash; }],
    ["http", (i: any) => { i.authority.origin = "http://example.org"; }],
    ["a path", (i: any) => { i.authority.origin = "https://example.org/a"; }],
    ["a user part", (i: any) => { i.authority.origin = "https://example.org@evil.test"; }],
    ["a look-alike letter", (i: any) => { i.authority.origin = "https://exаmple.org"; }],
    ["a direction mark", (i: any) => { i.authority.origin = "https://example.org‮"; }],
  ])("refuses %s", (_name, mutate) => {
    const value = input();
    mutate(value);
    expect(parseSitePermission(value, bound)).toBeNull();
  });
});

describe("the phone link of a site permission", () => {
  const send = vi.fn();
  const controller = new AbortController();
  const owner = { token: "synthetic", tenantId: "t1", userId: "u1", generation: 3 } as never;
  const pairedId = "p16_" + actionId;
  const digest = async (text: string) => createHash("sha256").update(text).digest("hex");
  const sort = (v: any): any => Array.isArray(v) ? v.map(sort) : v && typeof v === "object"
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
  const phone = { credential: () => ({ deviceId: "d", keyId: "k" }), userId: "u1", tenantId: "t1", generation: 3,
    active: () => true, enrolled: () => true, signal: controller.signal, handle: () => "b".repeat(64) } as PhoneSession;
  beforeEach(() => { vi.stubGlobal("fetch", send); setAuthSessionAccessor(() => ({ token: "synthetic", tenantId: "t1", userId: "u1", generation: 3 }) as never); });
  afterEach(() => { send.mockReset(); vi.unstubAllGlobals(); });

  async function read(value: unknown, runId = approvalRunId) {
    const action = { toolName: SITE_PERMISSION_TOOL, amountUsd: null, input: value };
    const hash = "v1:" + await digest(JSON.stringify(sort({ v: 1, tenantId: "t1", runId, type: "SPEND", ...action })));
    const recipient = { approvalId: pairedId, runId, pipelineId: "p1", companyId: "c1" };
    for (const reply of [recipient, { companyId: "c1", pipelineId: "p1", surface: "desktop", action,
      fields: { userId: "u1", tenantId: "t1", sessionId: "s", deviceId: "d", keyId: "k", approvalId: pairedId, runId, actionId,
        actionHash: hash, expiresAtMs: Date.now() + 60000, nonce: "a".repeat(32) } }, recipient])
      send.mockResolvedValueOnce(Response.json(reply));
    return readPairedChange(pairedId, owner, api, phone, () => true, digest);
  }

  it("shows the site from the signed bytes, not as a review without effect", async () => {
    const change = await read(input());
    expect(change?.site).toEqual({ origin: "https://example.org", duration: "task" });
    expect(change?.execution).toBeNull();
    const shown = JSON.parse(change!.text);
    expect(shown).toMatchObject({ sitePermission: true, toolName: SITE_PERMISSION_TOOL,
      input: { authority: { origin: "https://example.org" } } });
    expect(shown.reviewOnly).toBeUndefined();
  });
  it("shows nothing for a permission it does not fully understand or on a review run", async () => {
    const always = input();
    always.choice.duration = "always";
    expect(await read(always)).toBeNull();
    expect(await read(input(), "pr16_" + actionId)).toBeNull();
  });
});

describe("copy", () => {
  it("names the site in all 14 locales, translated outside English", () => {
    expect(Object.keys(SITE_PERMISSION_COPY_FOR_TESTS)).toHaveLength(14);
    for (const [locale, copy] of Object.entries(SITE_PERMISSION_COPY_FOR_TESTS)) {
      for (const duration of ["once", "task"] as const) {
        expect(copy[duration].split("{site}")).toHaveLength(2);
        if (locale !== "en") expect(copy[duration]).not.toBe(SITE_PERMISSION_COPY_FOR_TESTS.en[duration]);
        expect(sitePermissionCopy({ origin: "https://example.org", duration }, locale as never)).toContain("⁦https://example.org⁩");
      }
      expect(copy.task).toContain("24");
    }
  });
});
