import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { artifactPrefix, artifactTail, isArtifactInput } from "./artifactSigner";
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
