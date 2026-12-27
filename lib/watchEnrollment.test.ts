import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { isRelayInput, relayKid } from "./relaySigner";
import { SUPPORTED_LOCALES } from "./localeRegistry";
import { SESSION_REPLY_COPY } from "./sessionReplyCopy";
import { WATCH_COPY_FOR_TESTS } from "./watchCopy";
import { enrollmentInput, enrollmentPrefix, enrollmentTailSource, isEnrollmentInput, parseEnrolled, parseWatchKey, possessionInput, WATCH_VALID_SEC } from "./watchEnrollment";

vi.mock("./i18n", () => ({ getLocale: () => "en" }));

const read = (file: string) => readFileSync(join(__dirname, "../native", file), "utf8");
const now = 1_800_000_000_000;
const e = { tenantId: "t_1", userId: "u_1", phoneDeviceId: "phone:" + "a".repeat(32), phoneKeyId: "key:" + "a".repeat(32),
  watchDeviceId: "watch:" + "b".repeat(32), watchKeyId: "wkey:" + "c".repeat(32), publicKey: "04" + "d".repeat(128),
  validForSec: WATCH_VALID_SEC, expiresAtMs: now + 90_000 };
const prefix = enrollmentPrefix(e.tenantId, e.userId, e.phoneDeviceId, e.phoneKeyId);

it("writes the exact texts of the contract", () => {
  expect(enrollmentInput(e)).toBe(`["braavo.watch-enrollment",1,"ES256","t_1","u_1","${e.phoneDeviceId}","${e.phoneKeyId}","${e.watchDeviceId}","${e.watchKeyId}","${e.publicKey}",3600,1800000090000]`);
  expect(possessionInput(e)).toBe(`["braavo.watch-possession",1,"ES256","t_1","u_1","${e.phoneDeviceId}","${e.phoneKeyId}","${e.watchDeviceId}","${e.watchKeyId}","${e.publicKey}",1800000090000]`);
});

it("signs only a fresh enrolment of a Watch key by this phone", () => {
  const ok = (change: object, at = now) => isEnrollmentInput(enrollmentInput({ ...e, ...change }), prefix, at);
  expect(ok({})).toBe(true);
  expect(ok({}, now + 90_000)).toBe(false);
  expect(ok({ expiresAtMs: now + 120_001 })).toBe(false);
  expect(ok({ userId: "u_2" })).toBe(false);
  expect(ok({ phoneKeyId: "key:" + "f".repeat(32) })).toBe(false);
  expect(ok({ watchDeviceId: "phone:" + "b".repeat(32) })).toBe(false);
  expect(ok({ watchKeyId: "key:" + "c".repeat(32) })).toBe(false);
  expect(ok({ publicKey: "02" + "d".repeat(64) })).toBe(false);
  expect(ok({ validForSec: 600 })).toBe(false);
  expect(isEnrollmentInput(possessionInput(e), prefix, now)).toBe(false);
  expect(isEnrollmentInput(enrollmentInput(e) + " ", prefix, now)).toBe(false);
});

it("shares no text with the sealed session's operation of the same phone key", () => {
  const relay = `braavo.relay.agreement.v1\n${relayKid(e.phoneDeviceId, e.phoneKeyId)}\n${"A".repeat(43)}\nsess_1\n1`;
  expect(isRelayInput(relay, e.phoneDeviceId, e.phoneKeyId)).toBe(true);
  expect(isEnrollmentInput(relay, prefix, now)).toBe(false);
  expect(isEnrollmentInput(enrollmentInput(e), prefix, now)).toBe(true);
  expect(isRelayInput(enrollmentInput(e), e.phoneDeviceId, e.phoneKeyId)).toBe(false);
});

it("keeps both natives on the same texts", () => {
  const swift = read("phone-key/PhoneKey.swift");
  const operation = swift.slice(swift.indexOf("func signWatch("), swift.indexOf("func signStop("));
  expect(operation).toContain('"[\\"braavo.watch-enrollment\\",1,\\"ES256\\",\\(scope),\\"phone:\\(id)\\",\\"key:\\(id)\\","');
  expect(operation).toContain("#/" + enrollmentTailSource + "/#");
  expect(operation).toContain("expires > now, expires <= now + 120_000");
  expect(operation).toContain("guard finished, ticket == id");
  expect(read("phone-key/PhoneKey.m")).toContain("RCT_EXTERN_METHOD(signWatch:(NSString *)ticket input:(NSString *)input");
  expect(read("watch-status/WatchDecision.swift")).toContain(
    '"[\\"braavo.watch-possession\\",1,\\"ES256\\",\\(account),\\"\\(phoneDevice)\\",\\"\\(phoneKey)\\",\\(watch),\\"\\(hex)\\",\\(expiresAtMs)]"');
  // One head for the messages on both sides, and every bridge method that lib/watchLink.ts calls.
  for (const file of ["WatchBridge.swift", "WatchLink.swift"]) expect(read("watch-status/" + file)).toContain('Data("decide-v1:".utf8)');
  for (const method of ["link:", "tell:", "nextTap:", "endTap)"]) expect(read("watch-status/WatchBridge.m")).toContain("RCT_EXTERN_METHOD(" + method);
});

it("reads only an exact answer of the Watch and of the server", () => {
  const answer = { device: e.watchDeviceId, key: e.watchKeyId, publicKey: e.publicKey, signature: "A".repeat(86) };
  expect(parseWatchKey(answer, "t_1", "u_1")).toEqual({ watchDeviceId: e.watchDeviceId, watchKeyId: e.watchKeyId, publicKey: e.publicKey, watchSignature: answer.signature });
  for (const change of [{ device: e.phoneDeviceId }, { key: e.phoneKeyId }, { publicKey: "04" }, { signature: "A" }, { more: 1 }]) {
    expect(parseWatchKey({ ...answer, ...change }, "t_1", "u_1")).toBeNull();
  }
  // An account id never takes a device namespace, in any case.
  for (const id of ["KEY:t", "Phone:t", "wAtCh:t", "WKEY:t"]) expect(parseWatchKey(answer, id, "u_1")).toBeNull();
  expect(parseWatchKey(answer, "keyring:t", "u_1")).not.toBeNull();
  const enrolled = { watchDeviceId: e.watchDeviceId, watchKeyId: e.watchKeyId, validUntilMs: now + 1, approvals: false };
  expect(parseEnrolled(enrolled, e.watchDeviceId, e.watchKeyId, now)).toEqual({ validUntilMs: now + 1, approvals: false });
  for (const change of [{ watchKeyId: "wkey:x" }, { validUntilMs: now }, { approvals: "true" }, { more: 1 }]) {
    expect(parseEnrolled({ ...enrolled, ...change }, e.watchDeviceId, e.watchKeyId, now)).toBeNull();
  }
});

it("has its own words in every language", () => {
  const labels = JSON.parse(read("watch-status/labels.json"));
  for (const locale of SUPPORTED_LOCALES) {
    const copy = WATCH_COPY_FOR_TESTS[locale];
    expect(Object.values(copy).filter(v => v.trim())).toHaveLength(5);
    expect(labels[locale].filter((v: string) => v.trim())).toHaveLength(11);
    // The Watch's idle text names the button of the iPhone by its own words.
    expect(labels[locale][0]).toContain(copy.connect);
    if (locale !== "en") for (const [k, v] of Object.entries(copy)) expect(v, `${locale}:${k}`).not.toBe(WATCH_COPY_FOR_TESTS.en[k as "sign"]);
  }
});

// The first strong letter decides from which end a line is laid out, so a Latin word in front needs U+200F before it.
it("starts every Arabic Watch sentence from the right", () => {
  const texts: string[] = [...JSON.parse(read("watch-status/labels.json")).ar, ...Object.values(WATCH_COPY_FOR_TESTS.ar), ...Object.values(SESSION_REPLY_COPY.ar)];
  const wrong = texts.filter(text => !/^[^\p{L}\u200e\u200f]*(?:\u200f|\p{Script=Arabic})/u.test(text));
  expect(wrong).toEqual([]);
  // Written as an escape, so that a reader of the file sees the mark.
  expect(read("watch-status/labels.json")).not.toContain("\u200f");
});
