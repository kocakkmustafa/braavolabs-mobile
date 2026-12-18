import { describe, expect, it, vi } from "vitest";
import { member, savedReader, type SavedSource, type SavedView } from "./savedMemory";

// #644 public synthetic projection. The company is authenticated separately.
const row = { id: "m_demo", type: "SEMANTIC", content: "Synthetic note", updatedAt: "2026-12-18T00:00:00.000Z" };
const setup = () => {
  const scope = new AbortController();
  const list = vi.fn<SavedSource["list"]>().mockResolvedValue([row]);
  const detail = vi.fn<SavedSource["detail"]>().mockResolvedValue(row);
  const owner = { tenantId: "tenant", userId: "user", generation: 2, token: "synthetic" };
  const source: SavedSource = { ...owner, companyId: "c_demo", membership: "MEMBER", signal: scope.signal, list, detail };
  let view: SavedView = { state: "closed" };
  const reader = savedReader(source, "c_demo", () => owner, () => true, next => { view = next; });
  view = reader.initial;
  return { reader, list, detail, source, scope, owner, view: () => view, read: (id?: string) => reader.read(view, id) };
};

describe("company saved memory", () => {
  it("reads only on demand, re-fetches details and does not cache on return", async () => {
    const h = setup();
    expect(h.list).not.toHaveBeenCalled();
    await h.read();
    expect(h.list).toHaveBeenCalledWith({ companyId: "c_demo", status: "APPROVED" }, expect.any(AbortSignal));
    const stale = h.view();
    expect(stale).toEqual({ state: "list", rows: [row] });
    await h.read("missing");
    expect(h.detail).not.toHaveBeenCalled();
    h.detail.mockResolvedValueOnce({ ...row, content: "Full current text" });
    const pending = h.read(row.id);
    expect(h.view()).toEqual({ state: "loading" });
    await pending;
    expect(h.detail).toHaveBeenCalledWith(row.id, { companyId: "c_demo" }, expect.any(AbortSignal));
    expect(h.view()).toEqual({ state: "detail", entry: { ...row, content: "Full current text" } });
    h.list.mockResolvedValueOnce([]);
    await h.read();
    expect(h.view()).toEqual({ state: "list", rows: [] });
    await h.reader.read(stale, row.id);
    expect(h.detail).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 404, 503, 0])("drops all rows on detail or list failure %i", async status => {
    const h = setup();
    await h.read();
    h.detail.mockRejectedValueOnce({ status, message: row.content });
    await h.read(row.id);
    expect(h.view()).toEqual({ state: "error" });
    h.list.mockRejectedValueOnce({ status });
    await h.read();
    expect(h.view()).toEqual({ state: "error" });
  });

  it.each(["tenant", "user", "generation", "membership", "company", "blur", "logout"])(
    "discards a late result after loss of %s", async reason => {
      for (const detail of [false, true]) {
        const h = setup();
        if (detail) await h.read();
        let complete!: (value: unknown) => void;
        const request = new Promise(resolve => { complete = resolve; });
        (detail ? h.detail : h.list).mockReturnValueOnce(request);
        const pending = h.read(detail ? row.id : undefined);
        if (reason === "tenant") h.owner.tenantId = "other";
        if (reason === "user") h.owner.userId = "other";
        if (reason === "generation") h.owner.generation++;
        if (reason === "logout") h.owner.token = "";
        if (reason === "membership") h.scope.abort();
        if (reason === "company") h.reader.dispose();
        if (reason === "blur") h.reader.close();
        complete(detail ? row : [row]);
        await pending;
        expect(h.view()).toEqual({ state: reason === "company" ? "loading" : "closed" });
      }
    },
  );

  it("keeps a newer empty response when a previous visit finishes late", async () => {
    const h = setup();
    let finish!: (value: unknown) => void;
    h.list.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const first = h.read();
    h.reader.close();
    expect(h.list.mock.calls[0][1].aborted).toBe(true);
    h.list.mockResolvedValueOnce([]);
    await h.read();
    finish([row]);
    await first;
    expect(h.view()).toEqual({ state: "list", rows: [] });
  });

  it("does not infer membership from a tenant admin or another company", () => {
    const h = setup();
    expect(member({ ...h.source, membership: "ADMIN" as "MEMBER" }, h.owner, "c_demo")).toBe(false);
    expect(member(h.source, h.owner, "other")).toBe(false);
    expect(member({ ...h.source, membership: "OWNER" }, h.owner, "c_demo")).toBe(true);
  });

  it("accepts the bounded projection in server order and drops it on revocation", async () => {
    const h = setup();
    const rows = Array.from({ length: 50 }, (_, i) => ({ ...row, id: "m_" + (99 - i), type: i ? "EPISODIC" : "PROCEDURAL" }));
    h.list.mockResolvedValueOnce(rows);
    await h.read();
    expect(h.view()).toEqual({ state: "list", rows });
    h.scope.abort();
    expect(h.view()).toEqual({ state: "closed" });
    await h.read();
    expect(h.list).toHaveBeenCalledTimes(1);
  });

  it("refuses malformed, mixed, duplicate, oversized and wrong-detail results", async () => {
    const h = setup();
    for (const bad of [null, {}, [row, row], [row, null], [{ ...row, type: "OTHER" }],
      [{ ...row, status: "CANDIDATE" }], [{ ...row, content: "" }], [{ ...row, updatedAt: "bad" }],
      Array.from({ length: 51 }, (_, i) => ({ ...row, id: String(i) }))]) {
      h.list.mockResolvedValueOnce(bad);
      await h.read();
      expect(h.view()).toEqual({ state: "error" });
    }
    await h.read();
    h.detail.mockResolvedValueOnce({ ...row, id: "other" });
    await h.read(row.id);
    expect(h.view()).toEqual({ state: "error" });
  });
});
