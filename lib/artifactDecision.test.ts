import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { expect, it, vi } from "vitest";
import { openArtifact, type ArtifactGrant } from "./artifactDecision";
import { artifactPrefix, isArtifactInput } from "./artifactSigner";
import fixture from "./artifact-review-v1.fixture.json";
import receipts from "./auditReceipt.fixture.json";
import type { Card } from "./artifactPreview";

vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_: string, text: string) => createHash("sha256").update(text).digest("hex"),
}));

function setup(kind: "PLAN" | "SPEC" = "PLAN") {
  const { preview, nowMs } = structuredClone(fixture);
  preview.kind = kind;
  const s = preview.signing;
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const view = new AbortController();
  const origin = new AbortController();
  const phone = new AbortController();
  const session = { userId: s.userId, tenantId: s.tenantId, generation: 4, token: "synthetic" };
  const owner = () => session;
  const card: Card = { id: s.approvalId, runId: s.runId, type: kind, status: "PENDING" };
  const receipt = { ...structuredClone(receipts.approved), decidedAtMs: nowMs + 1 };
  const { actorRef, sessionRef, phoneSessionRef, deviceRef, scope } = receipt;
  const post = vi.fn(async (path: string, _body: unknown, _signal: AbortSignal) =>
    path === "/artifact-review/v1/preview" ? preview : receipt);
  const confirmES256 = vi.fn(async (input: string) =>
    sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"));
  const grant: ArtifactGrant = {
    phone: { ...session, signal: phone.signal, credential: () => ({ deviceId: s.deviceId, keyId: s.keyId }),
      enrolled: () => true, active: () => true, handle: () => null, confirmArtifact: confirmES256 },
    expected: { ...s, generation: 4, kind, revision: preview.revision, digest: preview.digest },
    serverNowMs: nowMs, requestStarted: performance.now(), signal: origin.signal, post,
    references: { actorRef, sessionRef, phoneSessionRef, deviceRef, ...scope },
  };
  return { publicKey, open: () => openArtifact(grant, card, owner, view.signal), post, confirmES256, receipt,
    preview, session, view, origin, phone, card, grant };
}

it.each(["APPROVED", "REJECTED"] as const)("signs exact #638 %s bytes once and checks commit", async decision => {
  const f = setup(decision === "APPROVED" ? "PLAN" : "SPEC");
  f.receipt.decision = decision;
  const review = await f.open();
  const { signing: s, digest, revision, text } = f.preview;
  expect(review?.preview.text).toBe(text);
  expect(f.post.mock.calls[0].slice(0, 2)).toEqual(["/artifact-review/v1/preview", { approvalId: s.approvalId }]);
  const first = review!.decide(decision);
  expect(await review!.decide("REJECTED")).toBeNull();
  expect(await first).toEqual({ decision, decidedAtMs: f.receipt.decidedAtMs });
  const signature = await f.confirmES256.mock.results[0].value;
  const protocol = "braavo.signed-approval";
  const bytes = Buffer.from(JSON.stringify([protocol, 1, "ES256", s.tenantId, s.userId, s.deviceId, s.keyId,
    s.sessionId, s.runId, s.approvalId, revision, s.actionHash, s.nonce, s.expiresAtMs, decision]));
  expect(verify("sha256", bytes, { key: f.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))).toBe(true);
  expect(f.post.mock.calls[2].slice(0, 2)).toEqual(["/artifact-review/v1/decide", {
    approvalId: s.approvalId, confirmation: { version: "artifact-review.v1", complete: true, revision, digest,
      decision, envelope: { protocol, version: 1, algorithm: "ES256", payload: { ...s, decision }, signature } },
  }]);
  expect(await f.open()).toBeNull();
  expect(f.post).toHaveBeenCalledTimes(3);
});

it.each(["view", "origin", "phone", "session", "token", "card", "signature"])("blocks stale signing on %s", async event => {
  const f = setup();
  const review = await f.open();
  if (event === "signature") f.confirmES256.mockResolvedValueOnce("invalid");
  const result = review!.decide("APPROVED");
  if (event === "session") f.session.generation++;
  if (event === "token") f.session.token = "replacement";
  if (event === "card") f.card.status = "REJECTED";
  if (event === "origin" || event === "phone" || event === "view") f[event].abort();
  expect(await result).toBeNull();
  expect(f.post).toHaveBeenCalledTimes(1);
});

it.each(["reference", "time", "decision", "transport", "abort"])("never reports success on %s mismatch", async event => {
  const f = setup();
  const review = await f.open();
  if (event === "reference") f.receipt.scope.actionRef = "a".repeat(32);
  if (event === "time") f.receipt.decidedAtMs = fixture.nowMs - 1;
  if (event === "decision") f.receipt.decision = "REJECTED";
  f.post.mockResolvedValueOnce(f.preview);
  if (event === "transport") f.post.mockRejectedValueOnce(new Error());
  if (event === "abort") f.post.mockImplementationOnce(async () => { f.origin.abort(); return f.receipt; });
  expect(await review!.decide("APPROVED")).toBeNull();
  expect(await review!.decide("APPROVED")).toBeNull();
  expect(f.post).toHaveBeenCalledTimes(3);
});

it("rejects substituted preview before signing", async () => {
  const f = setup();
  f.preview.text += "!";
  expect(await f.open()).toBeNull();
  expect(f.confirmES256).not.toHaveBeenCalled();
});

it("refuses timestamps outside the platform Date range", async () => {
  const f = setup();
  const expiresAtMs = 8_640_000_000_000_001;
  Object.assign(f.grant, { serverNowMs: expiresAtMs - 10000 });
  Object.assign(f.grant.expected, { expiresAtMs });
  f.preview.signing.expiresAtMs = expiresAtMs;
  expect(await f.open()).toBeNull();
  expect(f.post).not.toHaveBeenCalled();
});

it("synchronously disables retained press callbacks during signing and after blur", async () => {
  const f = setup();
  const review = (await f.open())!;
  const press = () => review.canSubmit() ? review.decide("APPROVED") : undefined;
  const result = press();
  expect(press()).toBeUndefined();
  expect(await result).toBeTruthy();
  expect(press()).toBeUndefined();
  const g = setup();
  const next = (await g.open())!;
  g.view.abort();
  expect(next.canSubmit()).toBe(false);
});

it.each(["cancelled", "revision", "nonce", "text", "reviewOnly", "abort", "offline"])(
  "withholds the signed SPEC when the second read reports %s", async event => {
    const f = setup("SPEC");
    const review = (await f.open())!;
    const next = structuredClone(f.preview);
    f.post.mockImplementationOnce(async (_path, _body, _signal) => {
      if (event === "cancelled") throw Error("denied");
      if (event === "revision") next.signing.actionId = next.revision = next.signing.approvalId;
      if (event === "nonce") next.signing.nonce = "a".repeat(32);
      if (event === "text") next.text += "!";
      if (event === "reviewOnly") Object.assign(next, { reviewOnly: true });
      if (event === "abort") f.origin.abort();
      if (event === "offline") throw Error("offline");
      return next;
    });
    expect(await review.decide("REJECTED")).toBeNull();
    expect(await review.decide("APPROVED")).toBeNull();
    expect(f.confirmES256).toHaveBeenCalledTimes(1);
    expect(f.post.mock.calls.map(([path, body]) => [path, body])).toEqual(
      Array(2).fill(["/artifact-review/v1/preview", { approvalId: f.card.id }]));
    if (event === "abort") expect(f.post.mock.calls[1][2].aborted).toBe(true);
  });

it("denies an unavailable owner before contacting the producer", async () => {
  const f = setup();
  const absent = () => { throw Error("closed"); };
  expect(await openArtifact(f.grant, f.card, absent, f.view.signal)).toBeNull();
  expect(f.post).not.toHaveBeenCalled();
});

it("matches the platform #638 vector byte for byte through the enrolled artifact signer", async () => {
  const f = setup();
  const { decisionRequest, publicJwk } = fixture;
  const { envelope } = decisionRequest.confirmation;
  f.confirmES256.mockResolvedValueOnce(envelope.signature);
  const review = (await f.open())!;
  expect(await review.decide("APPROVED")).toBeTruthy();
  const p = envelope.payload;
  // Platform signed-approval encode(): exact array, UTF-8 bytes.
  const encoded = JSON.stringify([envelope.protocol, envelope.version, envelope.algorithm, p.tenantId, p.userId,
    p.deviceId, p.keyId, p.sessionId, p.runId, p.approvalId, p.actionId, p.actionHash, p.nonce, p.expiresAtMs, p.decision]);
  const input = f.confirmES256.mock.calls[0][0];
  expect(input).toBe(encoded);
  expect(isArtifactInput(input, artifactPrefix(p.tenantId, p.userId, p.deviceId, p.keyId))).toBe(true);
  const key = await crypto.subtle.importKey("jwk", publicJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  expect(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key,
    Buffer.from(envelope.signature, "base64url"), new TextEncoder().encode(input))).toBe(true);
  expect(f.post.mock.calls[2][1]).toEqual(decisionRequest);
});

it("signs nothing without the enrolled artifact signer", async () => {
  const f = setup();
  Object.assign(f.grant, { phone: { ...f.grant.phone, confirmArtifact: undefined } });
  const review = (await f.open())!;
  expect(review.canSubmit()).toBe(true);
  expect(await review.decide("APPROVED")).toBeNull();
  expect(f.confirmES256).not.toHaveBeenCalled();
});
