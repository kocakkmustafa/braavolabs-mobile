import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { changed, SAVED_MEMORY_EDIT, type EditPort, type EditView } from "./memoryEdit";
import { savedReader, type SavedSource, type SavedView } from "./savedMemory";

const companyId = "c_demo";
const parent = { id: "m_demo", type: "SEMANTIC", updatedAt: "2026-12-18T00:00:00.000Z", content: "Synthetic note" };
const proposal = { version: "memory-edit.v1", id: parent.id, candidateId: "p_demo", status: "CANDIDATE" };
const serverNowMs = Date.parse(parent.updatedAt) + 10000;
const proof = {
  version: "memory-replacement.v1", expiresAtMs: serverNowMs + 1000, review: "a".repeat(64),
  replaces: { id: parent.id, updatedAt: parent.updatedAt },
  item: { id: proposal.candidateId, type: parent.type, companyId, updatedAt: new Date(serverNowMs).toISOString(),
    confidence: 0.5, content: "New text" },
};
const tick = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });
async function setup(enabled = true, membership: SavedSource["membership"] = "OWNER", tenantRole = "ADMIN") {
  const access = new AbortController();
  const owner = { tenantId: "tenant", userId: "user", generation: 2, token: "synthetic" };
  const list = vi.fn().mockResolvedValue([parent]);
  const edit = vi.fn<EditPort["edit"]>().mockResolvedValue(proposal);
  const preview = vi.fn<EditPort["preview"]>().mockResolvedValue({ response: proof, serverNowMs });
  const decide = vi.fn<EditPort["decide"]>().mockResolvedValue({ version: proof.version, id: proof.item.id, status: "APPROVED" });
  const edits = { tenantRole: tenantRole as EditPort["tenantRole"], edit, preview, decide };
  const source: SavedSource = { ...owner, companyId, membership, list, detail: async () => parent, edits, signal: access.signal };
  let view: SavedView = { state: "closed" };
  const reader = savedReader(source, companyId, () => owner, () => true, next => { view = next; }, enabled);
  await reader.read(reader.initial);
  await reader.read(view, parent.id);
  function stage<K extends EditView["stage"]>(name: K) {
    if (view.state !== "detail" || view.editor?.stage !== name) throw new Error("Expected " + name);
    return view.editor as Extract<EditView, { stage: K }>;
  }
  function propose() {
    stage("draft").propose(proof.item.content);
    const confirmation = stage("confirm");
    expect(edit).not.toHaveBeenCalled();
    confirmation.confirm();
    confirmation.confirm();
  }
  async function pending() {
    propose();
    await tick();
    return stage("pending");
  }
  async function review() {
    (await pending()).preview();
    await tick();
    return stage("review");
  }
  return { access, owner, edits, list, edit, preview, decide, reader, stage, propose, pending, review, view: () => view };
}

it("requires both roles, explicit feature enablement and a fresh detail", async () => {
  expect(SAVED_MEMORY_EDIT).toBe(false);
  for (const h of [await setup(false), await setup(true, "MEMBER"), await setup(true, "OWNER", "MEMBER")]) {
    expect(h.view()).toEqual({ state: "detail", entry: parent });
    expect(h.edit).not.toHaveBeenCalled();
  }
});

it("rejects unchanged, unsafe, blank and over-limit UTF-16 without truncating", async () => {
  const h = await setup();
  for (const text of ["", "  ", parent.content, "a\0b", "\ud800", "😀".repeat(4001)]) h.stage("draft").propose(text);
  expect(changed(parent.content, "😀".repeat(4000))).toBe(true);
  h.stage("draft").propose("  New text  ");
  const stale = h.stage("confirm");
  stale.cancel();
  stale.confirm();
  expect(h.edit).not.toHaveBeenCalled();
});

it("proposes once, withdraws only its own pending version and reloads", async () => {
  const h = await setup(true, "OWNER", "OWNER");
  const p = await h.pending();
  expect(h.edit).toHaveBeenCalledTimes(1);
  expect(h.edit.mock.calls[0].slice(0, 2)).toEqual([parent.id, {
    action: "PROPOSE", version: proposal.version, companyId, confirmed: true, updatedAt: parent.updatedAt, content: "New text",
  }]);
  h.edit.mockResolvedValueOnce({ ...proposal, status: "DEPRECATED" });
  p.withdraw();
  expect(h.edit).toHaveBeenCalledTimes(1);
  const confirmation = h.stage("confirm");
  confirmation.confirm();
  await tick();
  p.withdraw();
  confirmation.confirm();
  expect(h.edit).toHaveBeenCalledTimes(2);
  expect(h.edit.mock.calls[1].slice(0, 2)).toEqual([parent.id, {
    action: "UNDO", version: proposal.version, companyId, confirmed: true, candidateId: "p_demo",
  }]);
  expect(h.view()).toEqual({ state: "list", rows: [parent] });
  expect(h.decide).not.toHaveBeenCalled();
});

it.each(["APPROVE", "REJECT"] as const)("requires a separate confirmed replacement %s", async action => {
  const h = await setup();
  const p = await h.pending();
  expect(h.preview).not.toHaveBeenCalled();
  p.preview();
  await tick();
  expect(h.preview.mock.calls[0].slice(0, 2)).toEqual(["p_demo", { companyId, action: "PREVIEW" }]);
  const review = h.stage("review");
  expect(JSON.stringify(review)).not.toContain(proof.review);
  review.choose(action);
  expect(h.decide).not.toHaveBeenCalled();
  h.decide.mockResolvedValueOnce({ version: proof.version, id: "p_demo", status: action === "APPROVE" ? "APPROVED" : "DEPRECATED" });
  const confirmation = h.stage("confirm");
  confirmation.confirm();
  await tick();
  p.withdraw();
  confirmation.confirm();
  expect(h.edit).toHaveBeenCalledTimes(1);
  expect(h.decide).toHaveBeenCalledTimes(1);
  expect(h.decide.mock.calls[0].slice(0, 2)).toEqual(["p_demo", {
    version: proof.version, companyId, confirmed: true, action, expiresAtMs: proof.expiresAtMs, review: proof.review,
  }]);
  expect(h.list).toHaveBeenCalledTimes(2);
  expect(h.view()).toEqual({ state: "list", rows: [parent] });
});

it.each([
  { version: "memory-consent.v1" }, { replaces: null }, { replaces: { ...proof.replaces, id: "another" } },
  { replaces: { ...proof.replaces, updatedAt: proof.item.updatedAt } }, { review: "missing" },
  { expiresAtMs: serverNowMs }, { expiresAtMs: serverNowMs + 300001 },
  ...[{ content: "substitution" }, { id: "wrong" }, { type: "EPISODIC" }, { companyId: "other" }, { confidence: NaN }]
    .map(change => ({ item: { ...proof.item, ...change } })),
])("invalid preview %# clears the proposal without deciding", async change => {
  const h = await setup();
  h.preview.mockResolvedValueOnce({ response: { ...proof, ...change }, serverNowMs });
  (await h.pending()).preview();
  await tick();
  expect(h.view()).toEqual({ state: "list", rows: [parent], editFailed: true });
  expect(h.decide).not.toHaveBeenCalled();
});

it.each(["expiry", "cancel", "account", "role", "blur", "revoked", "dispose"])("invalidates confirmation on %s", async cause => {
  const h = await setup();
  (await h.review()).choose("APPROVE");
  const old = h.stage("confirm");
  if (cause === "expiry") vi.advanceTimersByTime(1000);
  if (cause === "cancel") old.cancel();
  if (cause === "account") h.owner.generation++;
  if (cause === "role") Object.assign(h.edits, { tenantRole: "MEMBER" });
  if (cause === "blur") h.reader.close();
  if (cause === "revoked") h.access.abort();
  if (cause === "dispose") h.reader.dispose();
  old.confirm();
  expect(h.decide).not.toHaveBeenCalled();
});

it.each([400, 401, 403, 404, 409])("does not replay a failed write %i", async status => {
  const h = await setup();
  h.edit.mockRejectedValueOnce({ status });
  h.propose();
  await tick();
  expect(h.list).toHaveBeenCalledTimes(2);
  expect(h.edit).toHaveBeenCalledTimes(1);
  expect(h.view()).toEqual({ state: "list", rows: [parent], editFailed: true });
});

it("ignores a late proposal after leaving and refuses an expired detail", async () => {
  const h = await setup();
  h.propose();
  h.reader.close();
  await tick();
  expect(h.view()).toEqual({ state: "closed" });
  const other = await setup();
  const draft = other.stage("draft");
  vi.advanceTimersByTime(300000);
  draft.propose("Late");
  expect(other.edit).not.toHaveBeenCalled();
});
