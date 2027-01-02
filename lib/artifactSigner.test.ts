import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { artifactPrefix, artifactTail, artifactWordsTail, isArtifactInput, isArtifactWordsInput } from "./artifactSigner";
import { vectors } from "./artifactReviewVectors";
import fixture from "./artifact-review-v1.fixture.json";

const read = (file: string) => readFileSync(new URL("../native/phone-key/" + file, import.meta.url), "utf8");
const body = artifactTail.source.slice(1, -1);

it("keeps the native artifact patterns identical to the JS pattern", () => {
  const swift = read("PhoneKey.swift").match(/wholeMatch\(of: #\/("\[A-Za-z0-9_:-\]\{1,200\}","\(\?!pr16_\|pex_\).*?)\/#\)/);
  expect(swift?.[1]).toBe(body);
  const java = read("ArtifactInput.java").match(/static final String TAIL = "(.*)";/);
  expect(java?.[1].replace(/\\(["\\])/g, "$1")).toBe(body);
  // The React Native bridge exports the dedicated operation on iOS and Android.
  expect(read("PhoneKey.m")).toContain("RCT_EXTERN_METHOD(signArtifact:(NSString *)ticket input:(NSString *)input");
  expect(read("PhoneKeyPackage.java")).toContain("@ReactMethod public synchronized void signArtifact(");
  // The decision operations sign p16_ approvals on a pr16_ or pex_ run only.
  for (const file of ["PhoneKey.swift", "PhoneKeyPackage.java"])
    expect(read(file)).toContain('"(?:pr16|pex)_[0-9a-f-]{36}');
});

it("accepts exactly the platform #638 vector input and nothing adjacent", () => {
  const p = fixture.decisionRequest.confirmation.envelope.payload;
  const prefix = artifactPrefix(p.tenantId, p.userId, p.deviceId, p.keyId);
  const encode = (o: typeof p) => JSON.stringify(["braavo.signed-approval", 1, "ES256", o.tenantId, o.userId, o.deviceId,
    o.keyId, o.sessionId, o.runId, o.approvalId, o.actionId, o.actionHash, o.nonce, o.expiresAtMs, o.decision]);
  const input = encode(p);
  expect(isArtifactInput(input, prefix)).toBe(true);
  expect(isArtifactInput(encode({ ...p, decision: "REJECTED" }), prefix)).toBe(true);
  for (const bad of [
    { runId: "pr16_" + p.approvalId }, { approvalId: "p16_" + p.approvalId }, { approvalId: p.approvalId.toUpperCase() },
    { actionId: "x" }, { actionHash: p.actionHash.slice(3) }, { nonce: p.nonce + "A" }, { expiresAtMs: 179759000000 },
    { decision: "INPUT" }, { sessionId: "" }, { runId: "a".repeat(201) },
  ]) expect(isArtifactInput(encode({ ...p, ...bad } as typeof p), prefix)).toBe(false);
  expect(isArtifactInput(input + " ", prefix)).toBe(false);
  expect(isArtifactInput(input, artifactPrefix(p.tenantId, p.userId, p.deviceId, "other"))).toBe(false);
  expect(isArtifactInput(input.replace("\"ES256\"", "\"ES384\""), prefix)).toBe(false);
});

it("keeps the patterns of a rejection with words identical, each in an operation of its own", () => {
  const words = artifactWordsTail.source.slice(1, -1);
  expect(words).toBe(body.replace('"(APPROVED|REJECTED)"', '"REJECTED","[a-f0-9]{64}"'));
  const swift = read("PhoneKey.swift").match(/func signArtifactWords\([\s\S]*?\n {4}\}\n/)![0];
  expect(swift.match(/wholeMatch\(of: #\/(.*?)\/#\)/)?.[1]).toBe(words);
  expect(swift).toContain('\\"braavo.signed-approval\\",2,');
  expect(swift).toContain("<= 1219");
  const java = read("ArtifactInput.java");
  expect(java.match(/static final String WORDS_TAIL = "(.*)";/)?.[1].replace(/\\(["\\])/g, "$1")).toBe(words);
  expect(java).toContain("<= 1219");
  expect(read("PhoneKey.m")).toContain("RCT_EXTERN_METHOD(signArtifactWords:(NSString *)ticket input:(NSString *)input");
  expect(read("PhoneKeyPackage.java")).toMatch(/@ReactMethod public synchronized void signArtifactWords\([^{]*\{\s*authorize\([^;]*finished && ArtifactInput\.validWords\(input, scope,/);
});

it("accepts the platform's version 2 input as version 2 only", () => {
  expect(vectors.v1).toEqual(fixture);
  const { v2 } = vectors, p = v2.preview.signing;
  const one = artifactPrefix(p.tenantId, p.userId, p.deviceId, p.keyId), two = artifactPrefix(p.tenantId, p.userId, p.deviceId, p.keyId, 2);
  const plain = v2.withoutWords.input;
  expect(isArtifactWordsInput(v2.input, two)).toBe(true);
  expect(isArtifactInput(plain, one)).toBe(true);
  for (const prefix of [one, two]) expect(isArtifactInput(v2.input, prefix)).toBe(false);
  for (const prefix of [one, two]) expect(isArtifactWordsInput(plain, prefix)).toBe(false);
  for (const bad of [v2.input + " ", v2.input.replace("REJECTED", "APPROVED"), v2.input.replace(",2,", ",1,"), plain.replace(",1,", ",2,"),
    v2.input.replace(/.{3}$/, '"]'), v2.input.replace(/"[a-f0-9]{64}"\]$/, m => m.toUpperCase()), v2.input.replace("synthetic-run", "pr16_" + p.approvalId)])
    expect(isArtifactWordsInput(bad, two), bad.slice(-90)).toBe(false);
  // The longest names a server may give still fit.
  const long = "a".repeat(200), key = "k".repeat(36);
  const input = JSON.stringify(["braavo.signed-approval", 2, "ES256", long, long, "phone:" + key.slice(4), key, long, long, p.approvalId, p.actionId, p.actionHash, p.nonce, p.expiresAtMs, "REJECTED", "a".repeat(64)]);
  expect(isArtifactWordsInput(input, artifactPrefix(long, long, "phone:" + key.slice(4), key, 2))).toBe(true);
});
