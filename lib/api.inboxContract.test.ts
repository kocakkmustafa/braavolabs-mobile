import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InboxShapeError, INBOX_BUCKETS, approvalAmount, countApprovals, mergeApprovalGroups, parseApprovalGroupsPage, parseApprovalsFlat,
  parseReceipt, parseRunsPage, receiptFailureKind, receiptVerified, removeApproval,
} from "./inboxModel";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));

const approvalRow = {
  run: { id: "r1", pipeline: { id: "pipe", company: { id: "company" } } },
  id: "ap1", runId: "r1", type: "SPEND", status: "PENDING", description: "Buy ads", amountUsd: "12.50",
  createdAt: "2026-11-10T00:00:00Z", expiresAt: null, metadata: { toolName: "ads.buy" }, artifact: null,
};
const runRow = { id: "r1", pipelineId: "p1", status: "RUNNING", state: "RUNNING", resultStatus: null, createdAt: "x", updatedAt: "y", bucket: "working" };

function jsonRes(body: unknown, headers: Record<string, string> = {}, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

beforeEach(() => { vi.resetModules(); vi.stubGlobal("fetch", vi.fn()); });
afterEach(() => { vi.unstubAllGlobals(); });

async function loadApi() {
  vi.stubEnv("EXPO_PUBLIC_MOCK", "");
  return (await import("./api")).api;
}

describe("buckets", () => {
  it("matches the web /inbox bucket names and order", () => {
    expect([...INBOX_BUCKETS]).toEqual(["working", "needs_approval", "done", "stuck"]);
  });
});

describe("pure parsers: three response shapes", () => {
  it("flat list: array body, cursor from the X-Next-Cursor header", () => {
    expect(parseApprovalsFlat([approvalRow], "cur-2")).toMatchObject({ nextCursor: "cur-2", approvals: [{ id: "ap1" }] });
    expect(parseApprovalsFlat([approvalRow], null).nextCursor).toBeNull();
    expect(parseApprovalsFlat([approvalRow], "").nextCursor).toBeNull();
  });
  it("groupBy=run: cursor in the body", () => {
    const page = parseApprovalGroupsPage({ groups: [{ runId: "r1", runTitle: "Pipe", approvals: [approvalRow] }], nextCursor: "g2" });
    expect(page.nextCursor).toBe("g2");
    expect(page.groups[0]).toMatchObject({ runId: "r1", runTitle: "Pipe" });
  });
  it("runs: cursor in the body", () => {
    expect(parseRunsPage({ runs: [runRow], nextCursor: null })).toMatchObject({ nextCursor: null, runs: [{ id: "r1" }] });
  });
});

describe("empty list vs error", () => {
  it("genuinely empty responses parse to empty pages", () => {
    expect(parseApprovalsFlat([], null).approvals).toEqual([]);
    expect(parseApprovalGroupsPage({ groups: [], nextCursor: null }).groups).toEqual([]);
    expect(parseRunsPage({ runs: [], nextCursor: null }).runs).toEqual([]);
  });
  it("wrong shapes throw instead of becoming a silent empty list", () => {
    expect(() => parseRunsPage([])).toThrow(InboxShapeError);
    expect(() => parseRunsPage({})).toThrow(InboxShapeError);
    expect(() => parseRunsPage({ runs: [{ nope: 1 }] })).toThrow(InboxShapeError);
    expect(() => parseApprovalGroupsPage([approvalRow])).toThrow(InboxShapeError);
    expect(() => parseApprovalGroupsPage({ groups: [{ runId: "r1" }] })).toThrow(InboxShapeError);
    expect(() => parseApprovalsFlat({ groups: [] }, null)).toThrow(InboxShapeError);
    expect(() => parseApprovalsFlat([{ nope: 1 }], null)).toThrow(InboxShapeError);
    expect(() => parseRunsPage({ runs: [], nextCursor: 5 })).toThrow(InboxShapeError);
  });
});

describe("api methods over a fake fetch", () => {
  it("listApprovalsPage reads X-Next-Cursor from the header and sends the cursor back", async () => {
    const api = await loadApi();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes([approvalRow], { "X-Next-Cursor": "hdr-1" }));
    const page = await api.listApprovalsPage("tok", "PENDING", "prev cur");
    expect(page.nextCursor).toBe("hdr-1");
    const url = String((fetch as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(url).toContain("/approvals?status=PENDING&limit=25&cursor=prev%20cur");
  });
  it("listApprovalsPage without header = last page", async () => {
    const api = await loadApi();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes([approvalRow]));
    expect((await api.listApprovalsPage("tok")).nextCursor).toBeNull();
  });
  it("inboxApprovalGroups uses groupBy=run and the body cursor", async () => {
    const api = await loadApi();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes({ groups: [{ runId: "r1", runTitle: null, approvals: [approvalRow] }], nextCursor: "b1" }, { "X-Next-Cursor": "IGNORED" }));
    const page = await api.inboxApprovalGroups("tok");
    expect(page.nextCursor).toBe("b1");
    expect(String((fetch as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain("groupBy=run");
  });
  it("inboxRuns passes the bucket and reads the body cursor", async () => {
    const api = await loadApi();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes({ runs: [runRow], nextCursor: "n" }));
    const page = await api.inboxRuns("tok", "stuck");
    expect(page.nextCursor).toBe("n");
    expect(String((fetch as ReturnType<typeof vi.fn>).mock.calls[0][0])).toContain("/runs?bucket=stuck&limit=25");
  });
  it("a 500 rejects (screen shows error + retry), it does not resolve to []", async () => {
    const api = await loadApi();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes({ error: "boom" }, {}, 500));
    await expect(api.inboxRuns("tok", "working")).rejects.toMatchObject({ status: 500 });
  });
  it("a 200 with the wrong shape rejects", async () => {
    const api = await loadApi();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes({ unexpected: true }));
    await expect(api.inboxApprovalGroups("tok")).rejects.toMatchObject({ name: "InboxShapeError" });
  });
  it("runReceipt: 404 receipt_not_found is 'none', other failures are 'error'", async () => {
    const api = await loadApi();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes({ error: "receipt_not_found" }, {}, 404));
    const err = await api.runReceipt("tok", "r1").catch((e) => e);
    expect(receiptFailureKind(err)).toBe("none");
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes({ error: "x" }, {}, 500));
    expect(receiptFailureKind(await api.runReceipt("tok", "r1").catch((e) => e))).toBe("error");
  });
  it("runReceipt parses the platform DTO", async () => {
    const api = await loadApi();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(jsonRes({
      id: "rc", runId: "r1", tenantId: "t", outcome: "COMPLETED", resultStatus: "VERIFIED", costUsd: 1.2,
      evidence: [{ kind: "test", ref: "ci#1", ok: true }], approvalIds: [], contentHash: "h", createdAt: "2026-11-10T00:00:00Z",
    }));
    const r = await api.runReceipt("tok", "r1");
    expect(receiptVerified(r)).toBe(true);
    expect(r.evidence).toHaveLength(1);
  });
});

describe("Approval field mapping (description / amountUsd / metadata)", () => {
  it("amountUsd accepts Decimal strings; zero/absent/garbage = no amount", () => {
    expect(approvalAmount({ amountUsd: "12.50" })).toBe(12.5);
    expect(approvalAmount({ amountUsd: 3 })).toBe(3);
    expect(approvalAmount({ amountUsd: "0" })).toBeNull();
    expect(approvalAmount({ amountUsd: null })).toBeNull();
    expect(approvalAmount({ amountUsd: "abc" })).toBeNull();
  });
  it("parsed rows are the API projection verbatim (not re-mapped to legacy names)", () => {
    const page = parseApprovalGroupsPage({ groups: [{ runId: "r1", runTitle: "P", approvals: [approvalRow] }], nextCursor: null });
    const a = page.groups[0].approvals[0];
    expect(a).toEqual(approvalRow);
    expect(a.description).toBe("Buy ads");
    expect(a.amountUsd).toBe("12.50");
    expect(approvalAmount(a)).toBe(12.5);
    expect(a.metadata.toolName).toBe("ads.buy");
  });
  it("merge dedupes by id across pages and removal drops empty groups", () => {
    const g1 = [{ runId: "r1", runTitle: "P", approvals: [approvalRow as never] }];
    const g2 = [{ runId: "r1", runTitle: "P", approvals: [approvalRow as never, { ...approvalRow, id: "ap2" } as never] }];
    const merged = mergeApprovalGroups(g1, g2);
    expect(merged[0].approvals.map((a) => a.id)).toEqual(["ap1", "ap2"]);
    expect(removeApproval(removeApproval(merged, "ap1"), "ap2")).toEqual([]);
  });
  it("countApprovals honours skip: a skipped PENDING row is not counted, without skip it is", () => {
    const groups = [{ runId: "r1", runTitle: "P", approvals: [approvalRow as never, { ...approvalRow, id: "ap2" } as never] }];
    expect(countApprovals(groups)).toBe(2);
    expect(countApprovals(groups, (a) => a.id === "ap2")).toBe(1);
    expect(countApprovals(groups, () => true)).toBe(0);
  });
  it("parseReceipt rejects garbage", () => {
    expect(() => parseReceipt({})).toThrow(InboxShapeError);
  });
});

describe("authorized push target", () => {
  it.each(["PENDING", "EXPIRED"])("finds exact %s card beyond the first page", async status => {
    const api = await loadApi();
    const { findApprovalTarget } = await import("./approvalTarget");
    const fetcher = vi.mocked(fetch);
    if (status === "EXPIRED") fetcher.mockResolvedValueOnce(jsonRes([]));
    fetcher.mockResolvedValueOnce(jsonRes([{ ...approvalRow, status, id: "other" }], { "X-Next-Cursor": "a&b" }))
      .mockResolvedValueOnce(jsonRes([{ ...approvalRow, status }]));
    expect(await findApprovalTarget("ap1", (s, c) => api.listApprovalsPage("tok", s, c, 100), () => true))
      .toEqual({ ...approvalRow, status });
    expect(fetcher.mock.calls.at(-1)![0]).toContain(`/approvals?status=${status}&limit=100&cursor=a%26b`);
  });

  it.each(["duplicate", "wrong status", "unsafe run", "cycle", "denied"])("rejects %s", async reason => {
    const { findApprovalTarget } = await import("./approvalTarget");
    const read = vi.fn(async () => {
      if (reason === "denied") throw new Error("403");
      const row = { ...approvalRow, status: reason === "wrong status" ? "APPROVED" : "PENDING",
        runId: reason === "unsafe run" ? "../x" : "run" };
      return parseApprovalsFlat(reason === "cycle" ? [] : reason === "duplicate" ? [row, row] : [row], "same");
    });
    await expect(findApprovalTarget("ap1", read, () => true)).rejects.toThrow();
    expect(read).toHaveBeenCalledTimes(reason === "cycle" ? 2 : 1);
  });

  it("drops a late match and stops paging after session loss", async () => {
    const { findApprovalTarget } = await import("./approvalTarget");
    let current = true;
    const read = vi.fn(async () => { current = false; return parseApprovalsFlat([approvalRow], "more"); });
    expect(await findApprovalTarget("ap1", read, () => current)).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });
});
