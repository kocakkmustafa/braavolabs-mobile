import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { it, expect, vi } from "vitest";
import { loadApprovalFrame } from "./approvalFrame";
import { openComputerPreview, type Binding } from "./computerPreview";
import type { Approval } from "./inboxModel";

function crc(buf: Buffer) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, c]);
}
function png(w: number, h: number) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  const raw = Buffer.alloc((w + 1) * h, 7);
  for (let y = 0; y < h; y++) raw[y * (w + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const bytes = png(32, 20);
const sha = createHash("sha256").update(bytes).digest("hex");
const sha256 = async (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const id = "p16_11111111-1111-4111-8111-111111111111";
const handle = "b".repeat(64);
const now = 10000;
const binding: Binding = {
  userId: "user", tenantId: "tenant", deviceId: "phone", keyId: "key",
  phoneSessionId: "paired", ownerSessionId: "host", nonce: "n".repeat(32), approvalId: id,
  runId: "waiting", pipelineId: "pipeline", companyId: "company", relaySessionId: "relay",
  computerSessionId: "computer", localTaskId: "task", localActionId: "action", computerId: "machine",
  connectionId: "connection", sessionId: "work", assignmentRunId: "running", stepId: "step",
  attemptMs: 1, assignmentRevision: 2, revision: 3, windowId: 4, capturedAtMs: 9000,
  expiresAtMs: 15000, grantExpiresAtMs: 12000, bundleId: "app.example", actionHash: "v1:" + "a".repeat(64),
  pngSha256: sha, x: 11, y: 7, pointsWidth: 16, pointsHeight: 10, op: "click", windowTitle: "List", background: false,
};
const baseFrame = { mediaType: "image/png", pngBase64: bytes.toString("base64"), pngSha256: sha, width: 32, height: 20, expiresAtMs: 12000 };
const reply = (over: Record<string, unknown> = {}) => ({
  version: "approval-frame.v1",
  serverNowMs: now,
  frame: { ...baseFrame },
  binding: { ...binding },
  scope: { pairedSession: "verified", assignment: "live" },
  ...over,
});
function setup(response: unknown = reply()) {
  const pair = new AbortController();
  const owner = { generation: 1, userId: "user", tenantId: "tenant", token: "jwt" };
  const phone = {
    ...owner, active: () => true, enrolled: () => true, signal: pair.signal,
    handle: () => handle, credential: () => ({ deviceId: "phone", keyId: "key" }),
  };
  const approvalFrame = vi.fn(async (..._a: unknown[]) => response);
  const load = (extra: Partial<Parameters<typeof loadApprovalFrame>[0]> = {}) =>
    loadApprovalFrame({ approvalId: id, owner: () => owner, phone, api: { approvalFrame }, sha256, ...extra });
  return { pair, owner, phone, approvalFrame, load };
}
const card: Approval = {
  id, runId: "waiting", status: "PENDING", metadata: {}, description: "private", amountUsd: null,
  createdAt: "", expiresAt: new Date(12000).toISOString(),
  run: { id: "waiting", pipeline: { id: "pipeline", company: { id: "company" } } },
};

it("accepts a matching frame and renders the real image", async () => {
  const t = setup();
  const src = await t.load();
  expect(src).not.toBeNull();
  const p = openComputerPreview(src!, card, () => t.owner);
  expect(p?.uri?.startsWith("data:image/png;base64,")).toBe(true);
  expect(p).toMatchObject({ x: 11, y: 7, pointsWidth: 16, pointsHeight: 10 });
  expect(t.approvalFrame).toHaveBeenCalledWith("jwt", id, handle, expect.any(AbortSignal));
});
it("is single use", async () => {
  const t = setup();
  const src = (await t.load())!;
  expect(openComputerPreview(src, card, () => t.owner)).not.toBeNull();
  expect(openComputerPreview(src, card, () => t.owner)).toBeNull();
});
it("fails closed on a PNG that does not match the signed digest", async () => {
  const other = Buffer.from(bytes);
  other[other.length - 20] ^= 1;
  const t = setup(reply({ frame: { ...baseFrame, pngBase64: other.toString("base64") } }));
  expect(await t.load()).toBeNull();
});
it("fails closed when frame and binding digests differ", async () => {
  expect(await setup(reply({ binding: { ...binding, pngSha256: "c".repeat(64) } })).load()).toBeNull();
});
it("fails closed on scope, version, extra keys and wrong approval", async () => {
  for (const r of [
    reply({ scope: { pairedSession: "verified", assignment: "stale" } }),
    reply({ scope: { pairedSession: "verified" } }),
    reply({ version: "approval-frame.v2" }),
    reply({ extra: 1 }),
    reply({ binding: { ...binding, approvalId: "p16_22222222-2222-4222-8222-222222222222" } }),
    reply({ binding: { ...binding, extra: 1 } }),
    reply({ binding: Object.fromEntries(Object.entries(binding).filter(([k]) => k !== "windowTitle")) }),
    reply({ frame: { ...baseFrame, mediaType: "image/jpeg" } }),
    reply({ frame: { ...baseFrame, width: 33 } }),
    reply({ frame: { ...baseFrame, expiresAtMs: now } }),
    reply({ frame: { ...baseFrame, pngBase64: "!!!!" } }),
    null,
    "x",
  ])
    expect(await setup(r).load()).toBeNull();
});
it("does not fetch for the wrong phone, id, or user", async () => {
  const a = setup();
  expect(await a.load({ phone: null })).toBeNull();
  expect(await a.load({ approvalId: "nope" })).toBeNull();
  expect(await a.load({ owner: () => ({ ...a.owner, userId: "other" }) })).toBeNull();
  expect(a.approvalFrame).not.toHaveBeenCalled();
});
it("drops the frame when the phone session ends", async () => {
  const t = setup();
  const src = (await t.load())!;
  t.pair.abort();
  expect(openComputerPreview(src, card, () => t.owner)).toBeNull();
  const u = setup();
  const p = openComputerPreview((await u.load())!, card, () => u.owner)!;
  expect(p.remaining()).toBeGreaterThan(0);
  u.pair.abort();
  expect(p.remaining()).toBe(0);
});
it("discards at frame expiry, not only at grant expiry", async () => {
  const t = setup(reply({ frame: { ...baseFrame, expiresAtMs: 10500 } }));
  const p = openComputerPreview((await t.load())!, card, () => t.owner)!;
  expect(p.remaining()).toBeLessThanOrEqual(500);
});
it("rejects a card for another run", async () => {
  const t = setup();
  expect(openComputerPreview((await t.load())!, { ...card, runId: "other" }, () => t.owner)).toBeNull();
});
it("rejects a click outside the screen", async () => {
  const t = setup(reply({ binding: { ...binding, x: 16 } }));
  const src = await t.load();
  expect(src && openComputerPreview(src, card, () => t.owner)).toBeNull();
});
it("rejects an image whose aspect ratio differs from the screen points", async () => {
  const t = setup(reply({ binding: { ...binding, pointsWidth: 16, pointsHeight: 16 } }));
  expect(await t.load()).toBeNull();
});
it("aborts the request with the caller signal and returns null", async () => {
  const t = setup();
  const stop = new AbortController();
  t.approvalFrame.mockImplementationOnce(async (...a: unknown[]) => {
    stop.abort();
    expect((a[3] as AbortSignal).aborted).toBe(true);
    return reply();
  });
  expect(await t.load({ signal: stop.signal })).toBeNull();
});
