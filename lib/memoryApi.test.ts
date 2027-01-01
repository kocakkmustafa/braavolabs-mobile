import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setApiRefreshHook, setAuthSessionAccessor, setOfflineModeAccessor } from "./api";
import { MEMORY_API, openMemoryApi } from "./memoryApi";
import { savedReader, type SavedView } from "./savedMemory";
import type { EditView } from "./memoryEdit";

vi.mock("./i18n", () => ({ t: (key: string) => key }));
const companyId = "c_demo";
const company = { id: companyId, name: "Demo" };
const owner = () => ({ tenantId: "tenant", userId: "user", token: "synthetic", generation: 1 });
let account = owner();
const session = () => account;
const me = { id: "user", tenant: { id: "tenant" }, role: "ADMIN" };
const members = { members: [{ userId: "user", role: "OWNER" }] };
const row = { id: "m_demo", content: "Saved", type: "SEMANTIC", updatedAt: "2026-12-18T01:00:00.000Z" };
const previous = { id: "m_old", content: "Earlier", updatedAt: "2026-12-18T00:00:00.000Z" };
const version = "memory-edit.v1";
const proposal = { version, id: row.id, candidateId: "p_demo", status: "CANDIDATE" };
const stamp = Date.parse(row.updatedAt) + 10000;
const preview = {
  version: "memory-replacement.v1", review: "a".repeat(64), serverNowMs: stamp, expiresAtMs: stamp + 300000,
  replaces: { id: row.id, updatedAt: row.updatedAt },
  item: { companyId, id: proposal.candidateId, content: previous.content, confidence: 0.5,
    updatedAt: new Date(stamp).toISOString(), type: row.type },
};
const ordinary = { version: "memory-consent.v1", review: preview.review, serverNowMs: stamp,
  expiresAtMs: preview.expiresAtMs, item: preview.item };
const page = { version: "memory-candidates.v1", items: [{ id: "p_demo" }], nextCursor: null };
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const send = vi.fn<typeof fetch>();
const reply = (data: unknown, status = 200) => send.mockResolvedValueOnce(response(data, status));
const options = () => ({ companyId, session, lifetime: new AbortController().signal });
const posts = () => send.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) =>
  [new URL(String(url)).pathname, JSON.parse(String(init?.body))]);
const tick = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  account = owner();
  vi.useFakeTimers();
  setAuthSessionAccessor(session);
  vi.stubGlobal("fetch", send);
  send.mockReset().mockRejectedValue(new Error("Unexpected synthetic request"));
});
afterEach(() => {
  setAuthSessionAccessor(null);
  setOfflineModeAccessor(null);
  setApiRefreshHook(null);
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function setup() {
  reply(me);
  reply(members);
  const api = await openMemoryApi(options());
  let view: SavedView = { state: "closed" };
  const reader = savedReader(api.source, companyId, session, () => true, next => { view = next; }, true, true);
  reply([row]);
  await reader.read(reader.initial);
  expect(view).toEqual({ state: "list", rows: [row] });
  reply(row);
  await reader.read(view, row.id);
  function stage<K extends EditView["stage"]>(name: K) {
    if (view.state !== "detail" || view.editor?.stage !== name) throw new Error("Expected " + name);
    return view.editor as Extract<EditView, { stage: K }>;
  }
  return { api, reader, stage, view: () => view };
}

it("uses the app bearer and no-store on every read and explicit proposal/withdrawal", async () => {
  expect(MEMORY_API).toBe(false);
  const h = await setup();
  expect(send.mock.calls.map(([url]) => String(url).split("/api/v1")[1])).toEqual([
    "/users/me", "/companies/c_demo/members", "/memory?companyId=c_demo&status=APPROVED", "/memory/m_demo?companyId=c_demo",
  ]);
  h.stage("draft").propose("New text");
  expect(posts()).toEqual([]);
  reply(proposal);
  h.stage("confirm").confirm();
  await tick();
  h.stage("pending").withdraw();
  reply({ ...proposal, status: "DEPRECATED" });
  reply([row]);
  h.stage("confirm").confirm();
  await tick();
  expect(posts()).toEqual([
    ["/api/v1/memory/m_demo/edit", { companyId, confirmed: true, version, action: "PROPOSE", updatedAt: row.updatedAt, content: "New text" }],
    ["/api/v1/memory/m_demo/edit", { companyId, confirmed: true, version, action: "UNDO", candidateId: proposal.candidateId }],
  ]);
  for (const [, init] of send.mock.calls) {
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic");
    expect(init?.cache).toBe("no-store");
  }
  expect(h.view().state).toBe("list");
});

it("restores by reference only and requires a fresh preview and separate approval", async () => {
  const h = await setup();
  reply({ version, ...preview.replaces, previous });
  h.stage("draft").previous!();
  await tick();
  expect(String(send.mock.calls.at(-1)?.[0])).toMatch(/memory\/m_demo\/edit\?companyId=c_demo$/);
  expect(h.stage("confirm").content).toBe(previous.content);
  reply(proposal);
  h.stage("confirm").confirm();
  await tick();
  expect(posts()[0][1]).toEqual({ version, confirmed: true, action: "RESTORE", companyId,
    updatedAt: row.updatedAt, previousId: previous.id, previousUpdatedAt: previous.updatedAt });
  reply(preview);
  h.stage("pending").preview();
  await tick();
  h.stage("review").choose("APPROVE");
  expect(posts()).toHaveLength(2);
  reply({ version: preview.version, id: proposal.candidateId, status: "APPROVED" });
  reply([]);
  const confirmation = h.stage("confirm");
  confirmation.confirm();
  confirmation.confirm();
  await tick();
  expect(posts().slice(1)).toEqual([
    ["/api/v1/memory/p_demo/consent", { companyId, action: "PREVIEW" }],
    ["/api/v1/memory/p_demo/consent", { companyId, confirmed: true, version: preview.version,
      action: "APPROVE", review: preview.review, expiresAtMs: preview.expiresAtMs }],
  ]);
  expect(JSON.stringify(posts())).not.toContain(previous.content);
  expect(h.view()).toEqual({ state: "list", rows: [] });
});

it("recovers a proposal after a lost response without repeating the POST", async () => {
  const h = await setup();
  send.mockRejectedValueOnce(new Error("lost"));
  reply([row]);
  h.stage("draft").propose("Earlier");
  h.stage("confirm").confirm();
  await tick();
  reply({ version, items: [{ id: row.id, candidateId: "p_demo", status: "CANDIDATE" }], nextCursor: null });
  await h.reader.pending!(h.view());
  expect(String(send.mock.calls.at(-1)?.[0])).toContain("/memory/edits/pending?companyId=c_demo");
  reply(row);
  reply(preview);
  await h.reader.read(h.view(), row.id);
  expect(h.stage("review").content).toBe(previous.content);
  expect(posts().map(([, body]) => body.action)).toEqual(["PROPOSE", "PREVIEW"]);
});

it.each([401, 403, 404])("retires all visible data on HTTP %i, even with a working refresh hook", async status => {
  const h = await setup();
  setApiRefreshHook(async () => { account.token = "new"; return account.token; });
  reply({ error: "revoked" }, status);
  h.stage("draft").propose("Changed");
  const stale = h.stage("confirm");
  stale.confirm();
  await tick();
  stale.confirm();
  expect(h.api.source.signal.aborted).toBe(true);
  expect(h.view()).toEqual({ state: "closed" });
  expect(posts()).toHaveLength(1);
});

it("keeps the entry for an open choice when its time is over, and only for that one", async () => {
  const h = await setup();
  h.reader.setChoosing(true);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(h.view()).toEqual({ state: "detail", entry: row, editFailed: true });
  expect(h.reader.busy()).toBe(false);
  reply([row]);
  await h.reader.read(h.view());
  reply(row);
  await h.reader.read(h.view(), row.id);
  reply([row]);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(h.view()).toEqual({ state: "list", rows: [row], editFailed: true });
  expect(posts()).toEqual([]);
});

it("closes after a successful withdrawal, also when a choice was opened meanwhile", async () => {
  const h = await setup();
  reply(proposal);
  h.stage("draft").propose("New text");
  h.stage("confirm").confirm();
  await tick();
  h.stage("pending").withdraw();
  reply({ ...proposal, status: "DEPRECATED" });
  reply([row]);
  h.stage("confirm").confirm();
  h.reader.setChoosing(true);
  await tick();
  expect(h.view()).toEqual({ state: "list", rows: [row] });
});

it("keeps no entry for an open choice when the account is another one", async () => {
  const h = await setup();
  h.reader.setChoosing(true);
  account.generation++;
  await vi.advanceTimersByTimeAsync(300_000);
  expect(h.view()).toEqual({ state: "closed" });
});

it.each(["nonmember", "ambiguous", "tenant", "user"])("denies an unbound scope: %s", async reason => {
  reply({ ...me, ...(reason === "tenant" ? { tenant: { id: "other" } } : reason === "user" ? { id: "other" } : {}) });
  reply({ members: reason === "ambiguous" ? [...members.members, ...members.members] : [] });
  await expect(openMemoryApi(options())).rejects.toThrow();
  expect(posts()).toEqual([]);
});

it.each(["member", "tenant member"])("does not issue edit capability for %s", async reason => {
  reply({ ...me, role: reason === "tenant member" ? "MEMBER" : "OWNER" });
  reply({ members: [{ userId: "user", role: reason === "member" ? "MEMBER" : "OWNER" }] });
  const api = await openMemoryApi(options());
  expect(Boolean(api.candidates)).toBe(reason === "member");
  expect(api.source.edits).toBeUndefined();
});

it("rejects a missing trusted sample, never substitutes local time", async () => {
  const h = await setup();
  reply({ ...preview, serverNowMs: undefined });
  await expect(h.api.source.edits!.preview("p_demo", { companyId, action: "PREVIEW" }, new AbortController().signal)).rejects.toThrow();
  expect(posts()).toHaveLength(1);
});

it("keeps ordinary review isolated, exact and one-shot", async () => {
  const h = await setup();
  const open = async (data: unknown) => {
    reply(page);
    const list = await h.api.candidates!(company);
    reply(data);
    return list.items[0].open();
  };
  await expect(open(preview)).rejects.toThrow();
  const candidate = await open(ordinary);
  expect(candidate.review.read(account, company)?.candidate.content).toBe(previous.content);
  reply({ version: ordinary.version, id: "p_demo", status: "DEPRECATED" });
  await candidate.confirm("REJECT");
  await expect(candidate.confirm("APPROVE")).rejects.toThrow();
  expect(posts().at(-1)?.[1]).toEqual({ companyId, action: "REJECT", version: ordinary.version,
    confirmed: true, review: preview.review, expiresAtMs: preview.expiresAtMs });
});

it("rejects detached operations and late data after owner change", async () => {
  const h = await setup();
  const signal = new AbortController().signal;
  let finish!: (v: Response) => void;
  send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const late = h.api.source.detail(row.id, { companyId }, signal);
  account.generation++;
  finish(response(row));
  await expect(late).rejects.toThrow();
  expect(h.view()).toEqual({ state: "closed" });
  await expect(h.api.source.list({ companyId, status: "APPROVED" }, signal)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(5);
});

it("respects offline mode and refuses foreign or unsafe paths before dispatch", async () => {
  const h = await setup();
  const signal = new AbortController().signal;
  expect(() => h.api.source.detail("..", { companyId }, signal)).toThrow();
  expect(() => h.api.source.detail(row.id, { companyId: "other" }, signal)).toThrow();
  setOfflineModeAccessor(() => true);
  await expect(h.api.source.edits!.preview("p_demo", { companyId, action: "PREVIEW" }, signal)).rejects.toThrow();
  expect(posts()).toEqual([]);
});

it("on 409 clears the edit, reads approved items again and never resubmits", async () => {
  const h = await setup();
  h.stage("draft").propose("Changed");
  reply({ error: "Review changed" }, 409);
  reply([]);
  const attempt = h.stage("confirm");
  attempt.confirm();
  await tick();
  attempt.confirm();
  expect(posts()).toHaveLength(1);
  expect(h.view()).toEqual({ state: "list", rows: [], editFailed: true });
});

it("invalidates an earlier ordinary preview on replacement, expiry and scope cancellation", async () => {
  const h = await setup();
  const open = async () => {
    reply(page);
    const list = await h.api.candidates!(company);
    reply(ordinary);
    return list.items[0].open();
  };
  const first = await open();
  const second = await open();
  await expect(first.confirm("APPROVE")).rejects.toThrow();
  vi.advanceTimersByTime(300000);
  await expect(second.confirm("APPROVE")).rejects.toThrow();
  const third = await open();
  h.api.retire();
  await expect(third.confirm("APPROVE")).rejects.toThrow();
  expect(posts().map(([, body]) => body.action)).toEqual(["PREVIEW", "PREVIEW", "PREVIEW"]);
});

it("aborts the HTTP request and suppresses its late result on company exit", async () => {
  reply(me);
  reply(members);
  const visit = new AbortController();
  const api = await openMemoryApi({ ...options(), lifetime: visit.signal });
  let resolve!: (response: Response) => void;
  send.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const loading = api.source.list({ companyId, status: "APPROVED" }, new AbortController().signal);
  const signal = send.mock.calls.at(-1)?.[1]?.signal;
  visit.abort();
  expect(signal?.aborted).toBe(true);
  resolve(response([row]));
  await expect(loading).rejects.toThrow();
  expect(api.source.signal.aborted).toBe(true);
});

it("never posts a previous confirmation under a rotated bearer with the same generation", async () => {
  const h = await setup();
  h.stage("draft").propose("Changed");
  const old = h.stage("confirm");
  account.token = "rotated";
  old.confirm();
  await tick();
  expect(posts()).toEqual([]);
  expect(h.api.source.signal.aborted).toBe(true);
  expect(h.view()).toEqual({ state: "closed" });

  reply({ ...me, role: "MEMBER" });
  reply(members);
  const fresh = await openMemoryApi(options());
  expect(fresh.source.edits).toBeUndefined();
  expect(new Headers(send.mock.calls.at(-1)?.[1]?.headers).get("authorization")).toBe("Bearer rotated");
});

it("rejects a late read after same-account rotation while the bearer remains valid to the app", async () => {
  const h = await setup();
  let finish!: (v: Response) => void;
  send.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const late = h.api.source.detail(row.id, { companyId }, new AbortController().signal);
  account.token = "rotated";
  finish(response(row));
  await expect(late).rejects.toThrow();
  expect(h.api.source.signal.aborted).toBe(true);
  expect(h.view()).toEqual({ state: "closed" });
});

it.each(["profile", "members"])("does not trigger a refresh loop on persistent %s denial", async endpoint => {
  const refresh = vi.fn(async () => { account.token = "rotated"; return account.token; });
  setApiRefreshHook(refresh);
  if (endpoint === "members") reply(me);
  send.mockImplementation(async () => response({ error: "denied" }, 401));
  await expect(openMemoryApi(options())).rejects.toThrow();
  expect(refresh).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(endpoint === "members" ? 2 : 1);
});

const full = Array.from({ length: 50 }, (_, i) => ({ id: "m_" + (100 + i) }));
it("paginates only via the current authorized ID page and binds approval to a fresh preview", async () => {
  const h = await setup();
  reply({ ...page, items: full, nextCursor: "m_149" });
  const first = await h.api.candidates!(company);
  expect(String(send.mock.calls.at(-1)?.[0])).toMatch(/memory\/candidates\/pending\?companyId=c_demo$/);
  reply(page);
  const second = await first.next!();
  await expect(first.next!()).rejects.toThrow();
  await expect(first.items[0].open()).rejects.toThrow();
  expect(String(send.mock.calls.at(-1)?.[0])).toMatch(/pending\?companyId=c_demo&cursor=m_149$/);
  expect(second.next).toBeNull();
  expect(posts()).toEqual([]);
  reply(ordinary);
  const opened = await second.items[0].open();
  await expect(second.items[0].open()).rejects.toThrow();
  expect(posts()).toEqual([["/api/v1/memory/p_demo/consent", { companyId, action: "PREVIEW" }]]);
  reply({ version: ordinary.version, id: "p_demo", status: "APPROVED" });
  await opened.confirm("APPROVE");
  expect(posts()[1][1]).toEqual({ version: ordinary.version, companyId, action: "APPROVE",
    confirmed: true, review: ordinary.review, expiresAtMs: ordinary.expiresAtMs });
});

it.each([{ version: "other" }, { items: [...full, ...page.items] }, { items: [{ id: ".." }] },
  { items: [{ id: "p_demo", content: "unexpected" }] }, { items: [...page.items, ...page.items] },
  { nextCursor: "p_demo" }, { items: full, nextCursor: "m_148" }, { extra: true }])(
  "refuses malformed candidate pages %#", async bad => {
    const h = await setup();
    reply({ ...page, ...bad });
    await expect(h.api.candidates!(company)).rejects.toThrow();
    expect(posts()).toEqual([]);
  });

it.each([undefined, null, "123", stamp - 1, stamp + 1, 0, 1.5])("fails closed on sample %s", async serverNowMs => {
  const h = await setup();
  reply(page);
  const list = await h.api.candidates!(company);
  reply({ ...ordinary, serverNowMs });
  await expect(list.items[0].open()).rejects.toThrow();
  expect(posts()).toHaveLength(1);
});

it("charges HTTP latency against the server window", async () => {
  const h = await setup();
  reply(page);
  const list = await h.api.candidates!(company);
  send.mockImplementationOnce(async () => {
    vi.advanceTimersByTime(1500);
    return response(ordinary);
  });
  const opened = await list.items[0].open();
  expect(opened.review.read(account, company)?.remaining).toBe(298500);
  vi.advanceTimersByTime(298500);
  await expect(opened.confirm("APPROVE")).rejects.toThrow();
  expect(posts()).toHaveLength(1);
});

it.each(["list", "preview", "decision"])("revokes all memory on membership loss during %s", async when => {
  const h = await setup();
  const deny = () => reply({}, 404);
  if (when === "list") {
    deny();
    await expect(h.api.candidates!(company)).rejects.toThrow();
  } else {
    reply(page);
    const list = await h.api.candidates!(company);
    if (when === "preview") {
      deny();
      await expect(list.items[0].open()).rejects.toThrow();
    } else {
      reply(ordinary);
      const opened = await list.items[0].open();
      deny();
      await expect(opened.confirm("REJECT")).rejects.toThrow();
      await expect(opened.confirm("REJECT")).rejects.toThrow();
      expect(posts()).toHaveLength(2);
    }
  }
  expect(h.view()).toEqual({ state: "closed" });
  expect(h.api.source.signal.aborted).toBe(true);
});

it("discards delayed candidate discovery after a new page or a bearer rotation", async () => {
  const h = await setup();
  for (const rotate of [false, true]) {
    let finish!: (v: Response) => void;
    send.mockImplementationOnce(() => new Promise(done => { finish = done; }));
    const late = h.api.candidates!(company);
    if (rotate) account.token = "rotated";
    else {
      reply({ ...page, items: [] });
      expect((await h.api.candidates!(company)).items).toEqual([]);
    }
    finish(response(page));
    await expect(late).rejects.toThrow();
  }
  expect(h.api.source.signal.aborted).toBe(true);
  expect(posts()).toEqual([]);
});
