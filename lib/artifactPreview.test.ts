import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { digestStringAsync } from "expo-crypto";
import { verifyPreview, type Card, type ReviewSource } from "./artifactPreview";
import fixture from "./artifact-review-v1.fixture.json";

vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: vi.fn(async (_: string, text: string) => createHash("sha256").update(text, "utf8").digest("hex")),
}));

// Public preview subset of #638 7f14b91f artifact-review-v1.json. No signing material.
const { preview, previewRequest, nowMs } = fixture;
function setup() {
  const controller = new AbortController();
  const owner = { tenantId: "synthetic-tenant", userId: "synthetic-user", generation: 4, token: "synthetic" };
  const card: Card = { id: previewRequest.approvalId, type: "PLAN", runId: "synthetic-run", status: "PENDING" };
  const source: ReviewSource = {
    expected: { ...preview.signing, generation: 4, kind: "PLAN", revision: preview.revision, digest: preview.digest },
    signal: controller.signal, serverNowMs: nowMs, requestStarted: performance.now(), response: structuredClone(preview),
  };
  return { controller, source, owner, card, read: (s = source) => verifyPreview(s, card, () => owner) };
}
afterEach(() => { vi.restoreAllMocks(); });

describe("read-only artifact-review.v1", () => {
  it("accepts the exact preview with independent pending identity", async () => {
    expect(await setup().read()).toEqual({ text: preview.text, kind: "PLAN", revision: preview.revision, digest: preview.digest });
  });

  it.each(["  Şartname\r\n🎉 e\u0301  ", "a".repeat(32768)])("preserves all UTF-8 text for SPEC %#", async text => {
    const { source, card, read } = setup();
    const digest = createHash("sha256").update(text).digest("hex");
    card.type = "SPEC";
    const spec = { ...source, expected: { ...source.expected, kind: "SPEC" as const, digest },
      response: { ...preview, kind: "SPEC", digest, text } };
    expect((await read(spec))?.text).toBe(text);
    expect(await read({ ...spec, response: { ...spec.response, text: text.slice(1) } })).toBeNull();
  });

  it.each([
    { complete: false }, { complete: 1 }, { version: "artifact-review.v2" }, { kind: "SPEC" }, { kind: "INPUT" },
    { text: preview.text + " " }, { text: null }, { digest: "a".repeat(64) }, { revision: previewRequest.approvalId },
    { signing: null }, { cancelled: true }, { truncated: true }, { status: "INVALIDATED" },
  ])("rejects an incomplete, altered or unknown preview %#", async change => {
    const { source, read } = setup();
    expect(await read({ ...source, response: { ...preview, ...change } })).toBeNull();
  });

  it.each([" ", "\uD800", "a\u0000b", "a\u202eb", "a".repeat(32769)])("rejects unsafe matching text %#", async text => {
    const { source, read } = setup();
    const digest = createHash("sha256").update(text).digest("hex");
    expect(await read({ ...source, expected: { ...source.expected, digest }, response: { ...preview, text, digest } })).toBeNull();
  });

  it.each(Object.keys(preview.signing))("rejects substituted %s", async field => {
    const { source, read } = setup();
    const signing = { ...preview.signing, [field]: field === "expiresAtMs" ? nowMs + 100 : "another" };
    expect(await read({ ...source, response: { ...preview, signing } })).toBeNull();
  });

  it.each(["abort", "owner", "generation", "run", "status", "logout", "expiry"])("discards a late hash after %s", async cause => {
    const { controller, owner, card, read } = setup();
    const pending = read();
    if (cause === "abort") controller.abort();
    if (cause === "owner") owner.userId = "another";
    if (cause === "generation") owner.generation++;
    if (cause === "run") card.runId = "other";
    if (cause === "status") card.status = "APPROVED";
    if (cause === "logout") owner.token = "";
    if (cause === "expiry") vi.spyOn(performance, "now").mockReturnValue(performance.now() + 15000);
    expect(await pending).toBeNull();
  });

  it("denies expired, oversized, missing and backwards time samples and failed crypto", async () => {
    const { source, read } = setup();
    for (const serverNowMs of [nowMs + 15000, nowMs - 300000, NaN]) {
      expect(await read({ ...source, serverNowMs })).toBeNull();
    }
    expect(await read({ ...source, requestStarted: performance.now() + 5000 })).toBeNull();
    vi.mocked(digestStringAsync).mockRejectedValueOnce(new Error("unavailable"));
    expect(await read()).toBeNull();
  });
});
