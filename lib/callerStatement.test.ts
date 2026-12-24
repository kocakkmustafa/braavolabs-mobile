import { expect, it } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  approvalTail, callerHead, callerInput, callerTail, canonicalJson, enrollmentInput, installationSeed, installationUuid,
  isCallerInput, isEnrollmentInput, isInstallationApproval, vouchingDevice,
} from "./callerStatement";

const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const now = 1_797_590_000_000;
const id = "c".repeat(32);
const publicKey = "04" + "ab".repeat(64);
const account = { tenantId: "t1", userId: "u1" };
const own = { ...account, installationId: installationUuid(hex(installationSeed(account, publicKey))), keyId: randomUUID(), publicKey };
const body = hex("null");

it("carries the exact patterns in both native checks", () => {
  const swift = readFileSync("native/phone-key/InstallationInput.swift", "utf8");
  const java = readFileSync("native/phone-key/InstallationInput.java", "utf8");
  const names = { HEAD: callerHead, TAIL: callerTail, DEVICE: vouchingDevice, APPROVAL: approvalTail };
  for (const [name, pattern] of Object.entries(names)) {
    const bare = pattern.source.slice(1, -1);
    expect(swift).toContain(`#/${bare}/#`);
    const literal = java.match(new RegExp(`String ${name} = (".*");`))![1];
    expect(JSON.parse(literal)).toBe(bare.replaceAll("\\/", "/"));
  }
});

it("derives the installation id as the natives do", () => {
  // The same vector as InstallationInputTest.java and installation-input.swift.
  expect(own.installationId).toBe("6bdf77a9-e2f5-8ac0-806a-02fe6ab9e322");
});

it("writes and takes only the exact caller statement of this installation", () => {
  const id = randomUUID();
  const input = callerInput(own, "POST /pipelines/abc/run", id, now, body);
  expect(input).toBe(`["braavo.caller",1,"ES256","POST /pipelines/abc/run","t1","u1","phone","${own.installationId}","${own.keyId}","${id}",${now},"${body}"]`);
  expect(isCallerInput(input, own, now)).toBe(true);
  expect(isCallerInput(input, own, now + 30_000)).toBe(true);
  expect(isCallerInput(input, own, now + 30_001)).toBe(false);
  expect(isCallerInput(input, own, now - 5_001)).toBe(false);
  expect(isCallerInput(input, { ...own, userId: "u2" }, now)).toBe(false);
  expect(isCallerInput(input + "\n", own, now)).toBe(false);
  for (const operation of ["GET /runs", "POST /auth/logout", "DELETE /device-pairing/x", "POST /executor/v1/enroll", "POST /a b", 'POST /a"b', "media.x"]) {
    expect(isCallerInput(callerInput(own, operation, id, now, body), own, now)).toBe(false);
  }
  expect(isCallerInput(callerInput(own, "media.generate", id, now, body), own, now)).toBe(true);
  expect(isInstallationApproval(input, { ...account, deviceId: "phone:" + id, keyId: "key:" + id }, now)).toBe(false);
});

it("writes one enrollment text that both keys take, each for its own half", () => {
  const e = { ...own, deviceId: "phone:" + id, deviceKeyId: "key:" + id, issuedAtMs: now };
  const input = enrollmentInput(e);
  const paired = { ...account, deviceId: e.deviceId, keyId: e.deviceKeyId };
  expect(isEnrollmentInput(input, own, now)).toBe(true);
  expect(isInstallationApproval(input, paired, now)).toBe(true);
  expect(isCallerInput(input, own, now)).toBe(false);
  expect(isEnrollmentInput(enrollmentInput({ ...e, deviceKeyId: "key:" + "d".repeat(32) }), own, now)).toBe(false);
  expect(isEnrollmentInput(enrollmentInput({ ...e, publicKey: "04" + "ac".repeat(64) }), own, now)).toBe(false);
  expect(isInstallationApproval(input, { ...paired, deviceId: "phone:" + "d".repeat(32) }, now)).toBe(false);
  expect(isInstallationApproval(enrollmentInput({ ...e, installationId: randomUUID() }), paired, now)).toBe(false);
  expect(isInstallationApproval(input, paired, now + 30_001)).toBe(false);
});

it("writes canonical JSON as the server does", () => {
  expect(canonicalJson({ b: 1.0, a: [1e-7, 1e21, null, "é\n"], c: undefined, Z: { y: true, x: false } }))
    .toBe('{"Z":{"x":false,"y":true},"a":[1e-7,1e+21,null,"é\\n"],"b":1}');
  // UTF-16 code units, not code points: U+1F600 (D83D ...) before U+FF61.
  expect(canonicalJson({ "｡": 1, "\u{1f600}": 2 })).toBe('{"\u{1f600}":2,"｡":1}');
  expect(canonicalJson({ 10: 1, 9: 2 })).toBe('{"10":1,"9":2}');
  expect(canonicalJson(null)).toBe("null");
});
