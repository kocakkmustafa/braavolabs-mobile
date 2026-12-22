import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { artifactPrefix, isArtifactInput } from "./artifactSigner";
import { isStopInput, stopInput, stopPrefix, stopTail } from "./stopSigner";

const read = (file: string) => readFileSync(new URL("../native/phone-key/" + file, import.meta.url), "utf8");
const now = 1800000001000;
// Same synthetic values as the platform stop-authority.test.ts.
const stop = { tenantId: "tenant1", userId: "user1", deviceId: "phone2", keyId: "key2", sessionId: "desktop1",
  runId: "run1", relaySessionId: "relay1", nonce: "s".repeat(32), expiresAtMs: now + 120000 };
const prefix = stopPrefix("tenant1", "user1", "phone2", "key2");

it("encodes the exact contract bytes", () => {
  expect(stopInput(stop)).toBe('["braavo.signed-stop",1,"ES256","tenant1","user1","phone2","key2","desktop1","run1","relay1","' +
    "s".repeat(32) + '",1800000121000]');
  expect(isStopInput(stopInput(stop), prefix, now)).toBe(true);
});

it("refuses adjacent shapes, other keys and windows over 120 s", () => {
  for (const bad of [{ nonce: "s".repeat(33) }, { nonce: "s".repeat(31) + "+" }, { runId: "" }, { runId: "a b" }, { relaySessionId: "é" },
    { sessionId: "a".repeat(201) }, { expiresAtMs: now }, { expiresAtMs: now + 120001 }, { expiresAtMs: now + 0.5 }, { userId: "other" }, { keyId: "key3" }])
    expect(isStopInput(stopInput({ ...stop, ...bad }), prefix, now), JSON.stringify(bad)).toBe(false);
  const input = stopInput(stop);
  for (const bad of [input + " ", input.slice(0, -1) + ',"APPROVED"]', input.replace("ES256", "ES384"), input.replace(",1,", ",2,"),
    input.replace("signed-stop", "signed-approval")]) expect(isStopInput(bad, prefix, now)).toBe(false);
});

it("is disjoint from signed-approval in both directions", () => {
  const id = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";
  const approval = JSON.stringify(["braavo.signed-approval", 1, "ES256", "tenant1", "user1", "phone2", "key2", "desktop1", "run1", id, id,
    "v1:" + "a".repeat(64), "s".repeat(32), now + 1000, "APPROVED"]);
  const other = artifactPrefix("tenant1", "user1", "phone2", "key2");
  expect(isArtifactInput(approval, other)).toBe(true);
  expect(isStopInput(approval, prefix, now)).toBe(false);
  expect(isArtifactInput(stopInput(stop), other)).toBe(false);
});

it("keeps the native Stop patterns identical and exports the operation on both platforms", () => {
  const body = stopTail.source.slice(1, -1);
  const swift = read("PhoneKey.swift");
  const operation = swift.slice(swift.indexOf("func signStop("), swift.indexOf("private func authorize("));
  expect(operation.match(/wholeMatch\(of: #\/(.*?)\/#\)/)?.[1]).toBe(body);
  expect(operation).toContain('"[\\"braavo.signed-stop\\",1,\\"ES256\\",\\(scope),\\"phone:\\(id)\\",\\"key:\\(id)\\","');
  const java = read("StopInput.java").match(/static final String TAIL = "(.*)";/);
  expect(java?.[1].replace(/\\(["\\])/g, "$1")).toBe(body);
  // Both natives also bound the window themselves.
  expect(operation).toContain("expires > now, expires <= now + 120_000");
  expect(read("StopInput.java")).toContain("expires > nowMs && expires <= nowMs + 120_000");
  expect(read("PhoneKey.m")).toContain("RCT_EXTERN_METHOD(signStop:(NSString *)ticket input:(NSString *)input");
  expect(read("PhoneKeyPackage.java")).toContain("@ReactMethod public synchronized void signStop(");
});
