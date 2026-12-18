import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MEMORY_EDIT_RECOVERY, pendingPage } from "./memoryRecovery";
import type { EditPort, EditView } from "./memoryEdit";
import { savedReader, type SavedSource, type SavedView } from "./savedMemory";

// Synthetic #650 handoff. No client history text in a restore command.
const companyId = "c_demo";
const version = "memory-edit.v1";
const parent = { id: "m_demo", type: "SEMANTIC", content: "Current text", updatedAt: "2026-12-18T01:00:00.000Z" };
const previous = { id: "m_old", content: "Earlier text", updatedAt: "2026-12-18T00:00:00.000Z" };
const history = { version, id: parent.id, updatedAt: parent.updatedAt, previous };
const pending = { id: parent.id, candidateId: "p_demo", status: "CANDIDATE" };
const page = { version, items: [pending], nextCursor: null };
const first = { version, items: Array.from({ length: 50 }, (_, i) =>
  ({ ...pending, id: "m" + i, candidateId: "p" + (100 + i) })), nextCursor: "p149" };
const serverNowMs = Date.parse(parent.updatedAt) + 5000;
const preview = { serverNowMs, response: {
  version: "memory-replacement.v1", expiresAtMs: serverNowMs + 1000, review: "a".repeat(64),
  replaces: { id: parent.id, updatedAt: parent.updatedAt },
  item: { id: pending.candidateId, type: parent.type, content: previous.content, updatedAt: new Date(serverNowMs).toISOString(),
    companyId, confidence: 0.5 },
} };
const tick = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

async function setup(recovery = true, membership: SavedSource["membership"] = "OWNER", tenantRole = "ADMIN") {
  const access = new AbortController();
  const owner = { tenantId: "tenant", userId: "user", generation: 3, token: "synthetic" };
  const lookup = vi.fn().mockResolvedValue(page);
  const prior = vi.fn().mockResolvedValue(history);
  const detail = vi.fn().mockResolvedValue(parent);
  const edit = vi.fn().mockResolvedValue({ version, ...pending });
  const inspect = vi.fn().mockResolvedValue(preview);
  const decide = vi.fn().mockResolvedValue({ version: preview.response.version, id: pending.candidateId, status: "APPROVED" });
  const edits: EditPort = { tenantRole: tenantRole as "ADMIN", recovery: { pending: lookup, previous: prior },
    edit, preview: inspect, decide };
  const source: SavedSource = { ...owner, companyId, membership, signal: access.signal,
    list: async () => [parent], detail, edits };
  let view: SavedView = { state: "closed" };
  const reader = savedReader(source, companyId, () => owner, () => true, v => { view = v; }, true, recovery);
  await reader.read(reader.initial);
  function stage<K extends EditView["stage"]>(name: K) {
    if (view.state !== "detail" || view.editor?.stage !== name) throw new Error("Expected " + name);
    return view.editor as Extract<EditView, { stage: K }>;
  }
  const open = () => reader.read(view, parent.id);
  const list = () => reader.pending!(view);
  return { owner, access, lookup, prior, edit, inspect, decide, detail, reader, stage, open, list, view: () => view };
}

it("is off by default and requires both authorities", async () => {
  expect(MEMORY_EDIT_RECOVERY).toBe(false);
  for (const h of [await setup(false), await setup(true, "MEMBER"), await setup(true, "OWNER", "MEMBER")]) {
    expect(h.reader.pending).toBeUndefined();
    await h.open();
    const view = h.view();
    expect(view.state === "detail" && view.editor?.stage === "draft" && !!view.editor.previous).toBeFalsy();
    expect(h.lookup).not.toHaveBeenCalled();
  }
});

it("recovers a lost response through 50+1 IDs, rereads parent and previews before withdrawal", async () => {
  const h = await setup();
  await h.open();
  h.edit.mockRejectedValueOnce({ status: 0 });
  h.stage("draft").propose(previous.content);
  h.stage("confirm").confirm();
  await tick();
  expect(h.edit).toHaveBeenCalledOnce();
  h.lookup.mockResolvedValueOnce(first);
  await h.list();
  const stale = h.view();
  expect(h.lookup.mock.calls[0][0]).toEqual({ companyId });
  expect(stale.state === "pending" && stale.items.length).toBe(50);
  await h.list();
  expect(h.lookup.mock.calls[1][0]).toEqual({ companyId, cursor: "p149" });
  await h.reader.pending!(stale);
  await h.list();
  expect(h.lookup).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(h.view())).not.toContain("content");
  await h.open();
  expect(h.detail).toHaveBeenCalledTimes(2);
  expect(h.inspect.mock.calls[0].slice(0, 2)).toEqual(["p_demo", { companyId, action: "PREVIEW" }]);
  expect(h.stage("review").content).toBe(previous.content);
  h.stage("review").withdraw!();
  h.edit.mockResolvedValueOnce({ version, ...pending, status: "DEPRECATED" });
  h.stage("confirm").confirm();
  await tick();
  expect(h.edit.mock.calls[1][1]).toEqual({ version, action: "UNDO", candidateId: "p_demo", companyId, confirmed: true });
  expect(h.decide).not.toHaveBeenCalled();
});

it.each([
  { items: [...first.items, pending] }, { nextCursor: "p_demo" }, { ...first, nextCursor: "wrong" },
  { items: [pending, pending] }, { items: [{ ...pending, content: "leak" }] },
  { items: [{ ...pending, status: "APPROVED" }] }, { items: [first.items[2], first.items[1]] },
])("rejects invalid page %#", change => {
  expect(() => pendingPage({ ...page, ...change })).toThrow();
});
it("rejects a nonadvancing cursor and accepts an empty final page", () => {
  expect(() => pendingPage(page, pending.candidateId)).toThrow();
  expect(pendingPage({ ...page, items: [] })).toEqual({ items: [], nextCursor: null });
});

it("uses only both revision references and requires a fresh separate confirmation", async () => {
  const h = await setup();
  await h.open();
  h.stage("draft").previous!();
  await tick();
  expect(h.prior.mock.calls[0].slice(0, 2)).toEqual([parent.id, { companyId }]);
  const confirm = h.stage("confirm");
  expect(confirm.action).toBe("RESTORE");
  expect(confirm.content).toBe(previous.content);
  expect(h.edit).not.toHaveBeenCalled();
  confirm.confirm();
  confirm.confirm();
  await tick();
  expect(h.edit).toHaveBeenCalledOnce();
  expect(h.edit.mock.calls[0].slice(0, 2)).toEqual([parent.id, {
    companyId, version, action: "RESTORE", confirmed: true, updatedAt: parent.updatedAt,
    previousId: previous.id, previousUpdatedAt: previous.updatedAt,
  }]);
  expect(h.inspect).not.toHaveBeenCalled();
  h.stage("pending").preview();
  await tick();
  h.stage("review").choose("APPROVE");
  expect(h.decide).not.toHaveBeenCalled();
  h.stage("confirm").confirm();
  await tick();
  expect(h.decide.mock.calls[0].slice(0, 2)).toEqual(["p_demo", { companyId, confirmed: true,
    action: "APPROVE", version: preview.response.version, review: preview.response.review, expiresAtMs: serverNowMs + 1000 }]);
  expect(h.view().state).toBe("list");
});

it.each(["parent", "predecessor", "stale", "cancel", "expiry", "revocation", "scope", "409", "changed text"])(
  "refuses unsafe restores after %s", async cause => {
    const h = await setup();
    await h.open();
    if (cause === "parent") h.prior.mockResolvedValueOnce({ ...history, id: "other" });
    if (cause === "predecessor") h.prior.mockResolvedValueOnce({ ...history, previous: { ...previous, id: parent.id } });
    if (cause === "stale") h.prior.mockResolvedValueOnce({ ...history, updatedAt: previous.updatedAt });
    h.stage("draft").previous!();
    await tick();
    if (!["parent", "predecessor", "stale"].includes(cause)) {
      const confirm = h.stage("confirm");
      if (cause === "cancel") confirm.cancel();
      if (cause === "expiry") vi.advanceTimersByTime(300000);
      if (cause === "revocation") h.access.abort();
      if (cause === "scope") h.owner.tenantId = "other";
      if (cause === "409") h.edit.mockRejectedValueOnce({ status: 409 });
      confirm.confirm();
      await tick();
      if (cause === "changed text") {
        h.inspect.mockResolvedValueOnce({ ...preview, response: { ...preview.response, item: { ...preview.response.item, content: "other" } } });
        h.stage("pending").preview();
        await tick();
      }
    }
    expect(h.edit).toHaveBeenCalledTimes(["409", "changed text"].includes(cause) ? 1 : 0);
    expect(h.decide).not.toHaveBeenCalled();
    if (["409", "changed text"].includes(cause)) expect(h.view()).toMatchObject({ state: "list", editFailed: true });
  },
);

it.each(["membership", "account", "blur", "404", "stale preview"])("drops delayed recovery after %s", async cause => {
  const h = await setup();
  await h.list();
  let finish!: (result: unknown) => void;
  h.inspect.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const request = h.open();
  await tick();
  if (cause === "membership") h.access.abort();
  if (cause === "account") h.owner.userId = "other";
  if (cause === "blur") h.reader.close();
  if (cause === "404") finish(Promise.reject({ status: 404 }));
  else finish({ ...preview, response: { ...preview.response, replaces: { ...preview.response.replaces,
    updatedAt: cause === "stale preview" ? previous.updatedAt : parent.updatedAt } } });
  await request;
  await tick();
  expect(h.view().state).toBe(["404", "stale preview"].includes(cause) ? "list" : "closed");
  expect(h.decide).not.toHaveBeenCalled();
  expect(h.edit).not.toHaveBeenCalled();
});
