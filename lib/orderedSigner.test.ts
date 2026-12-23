import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { artifactPrefix, isArtifactInput } from "./artifactSigner";
import { isOrderedInput, orderedPrefix, orderedTail } from "./orderedSigner";
import { decisionTail } from "./phoneKey";
import { isStopInput, stopPrefix } from "./stopSigner";

const read = (file: string) => readFileSync(new URL("../native/phone-key/" + file, import.meta.url), "utf8");
const id = "403e6e5c-9ad6-46e2-b643-6f244f89bb32";
const prefix = orderedPrefix("tenant1", "user1", "phone2", "key2");
const good = { session: "origin", run: "run1", approval: "ordered-review:" + id, action: "step:0:1", hash: "v1:" + "a".repeat(64),
  nonce: id.replace(/-/g, ""), until: 1800000121000, decision: "APPROVED" };
const encode = (o: typeof good) => JSON.stringify(["braavo.signed-approval", 1, "ES256", "tenant1", "user1", "phone2", "key2",
  o.session, o.run, o.approval, o.action, o.hash, o.nonce, o.until, o.decision]);

it("keeps both native patterns identical and exports the operation on both platforms", () => {
  const body = orderedTail.source.slice(1, -1);
  const swift = read("PhoneKey.swift");
  const operation = swift.slice(swift.indexOf("func signOrdered("), swift.indexOf("func signStop("));
  expect(operation.match(/wholeMatch\(of: #\/(.*?)\/#\)/)?.[1]).toBe(body);
  // Only the enrolled key, only in front, only one prompt at a time.
  expect(operation).toContain("applicationState == .active, finished, ticket == id, let key, context == nil");
  expect(operation).toContain('"[\\"braavo.signed-approval\\",1,\\"ES256\\",\\(scope),\\"phone:\\(id)\\",\\"key:\\(id)\\","');
  const java = read("OrderedInput.java").match(/static final String TAIL = "(.*)";/);
  expect(java?.[1].replace(/\\(["\\])/g, "$1")).toBe(body);
  expect(read("PhoneKey.m")).toContain("RCT_EXTERN_METHOD(signOrdered:(NSString *)ticket input:(NSString *)input");
  expect(read("PhoneKeyPackage.java")).toMatch(/@ReactMethod public synchronized void signOrdered\([^{]*\{\s*authorize\([^;]*finished && OrderedInput\.valid\(input, scope, id\)\);/);
});

it("accepts one ordered review and nothing adjacent", () => {
  expect(isOrderedInput(encode(good), prefix)).toBe(true);
  expect(isOrderedInput(encode({ ...good, decision: "REJECTED", action: "step:12:3" }), prefix)).toBe(true);
  for (const bad of [{ approval: id }, { approval: "p16_" + id }, { approval: "ordered-review:" + id.toUpperCase() }, { action: id }, { action: "step:01:0" },
    { action: "step:0" }, { hash: "a".repeat(64) }, { nonce: id }, { nonce: "A".repeat(32) }, { until: 180000012100 }, { decision: "INPUT" }, { run: "" }, { run: "a b" }])
    expect(isOrderedInput(encode({ ...good, ...bad }), prefix), JSON.stringify(bad)).toBe(false);
  expect(isOrderedInput(encode(good) + " ", prefix)).toBe(false);
  expect(isOrderedInput(encode(good), orderedPrefix("tenant1", "user1", "phone2", "other"))).toBe(false);
});

it("is refused by every other operation, and refuses theirs", () => {
  const tail = encode(good).slice(prefix.length);
  expect(decisionTail.test(tail)).toBe(false);
  expect(isArtifactInput(encode(good), artifactPrefix("tenant1", "user1", "phone2", "key2"))).toBe(false);
  expect(isStopInput(encode(good), stopPrefix("tenant1", "user1", "phone2", "key2"), good.until - 1000)).toBe(false);
  const nonce = "s".repeat(32);
  const paired = encode({ ...good, run: "pr16_" + id, approval: "p16_" + id, action: id, nonce });
  const artifact = encode({ ...good, approval: id, action: id, nonce });
  expect(decisionTail.test(paired.slice(prefix.length))).toBe(true);
  expect(isArtifactInput(artifact, artifactPrefix("tenant1", "user1", "phone2", "key2"))).toBe(true);
  for (const other of [paired, artifact]) expect(isOrderedInput(other, prefix)).toBe(false);
});
