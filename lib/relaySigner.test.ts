import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { expect, it } from "vitest";
import { bindingStatement } from "./relay-sealed-core";
import { isLastingRelayInput, isRelayInput, lastingKid, relayKid, relayTail } from "./relaySigner";

const id = "c".repeat(32), device = "phone:" + id, own = "key:" + id;
const pub = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO_-";
const session = "sess_403e6e5c-9ad6-46e2-b643-6f244f89bb32";

it("takes exactly the contract's statement for this phone", () => {
  const good = bindingStatement(relayKid(device, own), pub, session, 30_900_000);
  expect(isRelayInput(good, device, own)).toBe(true);
  for (const bad of [good + "\n", good + " ", " " + good, good.replace(".v1", ".v2"), good.replace(pub, pub + "A"), good.replace("sess_", "x_"),
    good.replace(session, session + "\nx"), good.replace("30900000", "0"), good.replace("30900000", "030900000"), good.replaceAll("\n", "\r\n"),
    JSON.stringify(["braavo.signed-stop", 1, "ES256"])]) expect(isRelayInput(bad, device, own), bad).toBe(false);
  expect(isRelayInput(good, "phone:" + "d".repeat(32), own)).toBe(false);
});

it("keeps the pattern identical on both platforms, after enrollment only", () => {
  const read = (file: string) => readFileSync(new URL("../native/phone-key/" + file, import.meta.url), "utf8");
  const body = relayTail.source.slice(1, -1);
  const swift = read("PhoneKey.swift");
  const operation = swift.slice(swift.indexOf("func signRelay("), swift.indexOf("private func authorize("));
  expect(operation).toContain("#/" + body + "/#");
  expect(operation).toContain("guard finished, ticket == id");
  const java = read("RelayInput.java").match(/static final String TAIL = "(.*)";/);
  expect(JSON.parse('"' + java![1] + '"')).toBe(body);
  expect(read("PhoneKey.m")).toContain("RCT_EXTERN_METHOD(signRelay:(NSString *)ticket input:(NSString *)input");
  const bridge = read("PhoneKeyPackage.java");
  expect(bridge).toContain("@ReactMethod public synchronized void signRelay(");
  expect(bridge).toContain("() -> finished && RelayInput.valid(input, id)");
});

it("the lasting key takes the same statement only under its own id, and neither key takes the other's", () => {
  const installation = "6bdf77a9-e2f5-8ac0-806a-02fe6ab9e322", key = randomUUID();
  const good = bindingStatement(lastingKid(installation, key), pub, session, 30_900_000);
  expect(isLastingRelayInput(good, installation, key)).toBe(true);
  expect(isRelayInput(good, device, own)).toBe(false);
  expect(isLastingRelayInput(bindingStatement(relayKid(device, own), pub, session, 30_900_000), installation, key)).toBe(false);
  for (const bad of ["", good + "\n", " " + good, good.replace(".v1", ".v2"), good.replace(pub, pub + "A"), good.replace("sess_", "x_"), good.replace(installation, key),
    good.replace("30900000", "0"), good.replaceAll("\n", "\r\n"), JSON.stringify(["braavo.caller", 1, "ES256"])]) expect(isLastingRelayInput(bad, installation, key), bad).toBe(false);
});

it("both native lasting keys carry the same pattern beside their two other texts", () => {
  const read = (file: string) => readFileSync(new URL("../native/phone-key/" + file, import.meta.url), "utf8");
  const prefix = "braavo.relay.agreement.v1\\nphone.";
  const swift = read("InstallationInput.swift"), java = read("InstallationInput.java");
  expect(swift).toContain("#/" + relayTail.source.slice(1, -1) + "/#");
  expect(swift).toContain(prefix);
  expect(java).toContain(prefix);
  expect(java).toContain("matches(RelayInput.TAIL)");
  expect(read("InstallationKey.swift")).toContain("|| InstallationInput.relay(input, installationId: installationId, keyId: keyId)");
  expect(read("InstallationKey.java")).toContain("!InstallationInput.relay(input, installationId, keyId)) return null;");
});
