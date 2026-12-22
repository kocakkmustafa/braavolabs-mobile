import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mapNotification } from "../node_modules/expo-notifications/build/utils/mapNotificationResponse";

// MOB-15: one Android enrollment with the build setting on, through the real modules: store, push
// registration, foreground listener, phone key adapter, enrollment. Stand-ins are the native side
// (notification events, key store) and the server, which checks every signature like the platform's
// device-pairing routes. A real FCM delivery and a real key store are not part of this test.
const native = vi.hoisted(() => ({ listeners: new Set<(n: unknown) => void>(), scheduled: vi.fn(), responses: vi.fn(), handler: null as null | { handleNotification(n: unknown): Promise<Record<string, boolean>> } }));
vi.mock("expo-notifications", () => ({
  AndroidImportance: { HIGH: 4, DEFAULT: 3 },
  setNotificationHandler: (handler: never) => { native.handler = handler; },
  setNotificationChannelAsync: vi.fn(),
  getPermissionsAsync: async () => ({ status: "granted" }),
  getExpoPushTokenAsync: async () => ({ data: "ExponentPushToken[synthetic]" }),
  scheduleNotificationAsync: native.scheduled,
  addNotificationResponseReceivedListener: native.responses,
  // As expo-notifications does it: the native bundle goes through its own mapping.
  addNotificationReceivedListener(listener: (n: unknown) => void) {
    const emit = (n: unknown) => listener(mapNotification(n as never));
    native.listeners.add(emit);
    return { remove: () => native.listeners.delete(emit) };
  },
}));
vi.mock("expo-device", () => ({ isDevice: true, osVersion: "17" }));
vi.mock("expo-constants", () => ({ default: { expoConfig: {} } }));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
vi.mock("./observability", () => ({ captureException: vi.fn() }));
vi.mock("./iosPairing", () => ({ listenIOSPairing: () => { throw Error("iOS bridge on Android"); } }));
vi.mock("./secureStorage", () => {
  const disk = new Map<string, string>();
  return { secureStorage: {
    getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); },
    removeItem: async (k: string) => { disk.delete(k); },
  } };
});
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" }, getRandomBytes: (n: number) => new Uint8Array(n),
  digestStringAsync: async (_: string, text: string) => createHash("sha256").update(text).digest("hex"),
  digest: async (_: string, bytes: Uint8Array) => Uint8Array.from(createHash("sha256").update(bytes).digest()).buffer,
}));

const user = { id: "user1", email: "a@example.test", name: "A" };
const token = `h.${Buffer.from(JSON.stringify({ pushSessionId: "00000000-0000-4000-8000-000000000001" })).toString("base64url")}.s`;
const qrText = "BRAAVO-PAIR|1|" + "ab".repeat(32);
const hex = () => randomBytes(32).toString("hex");
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

/** What Expo's Android side hands to JavaScript for a data message sent through Expo's push service. */
const bundle = (data: unknown, type = "push") => ({ date: 1, request: { identifier: "0:1", trigger: { type },
  content: { title: null, subtitle: null, body: null, sound: null, dataString: JSON.stringify(data) } } });
const receive = (n: unknown) => [...native.listeners].forEach(fn => fn(n));

function server(deliver: (challenge: { kind: string; challengeId: string; nonce: string }) => void) {
  const handle = hex(), intentId = hex(), challengeId = hex(), nonce = hex();
  const calls: string[] = [];
  const refused: string[] = [];
  let phone = { deviceId: "", keyId: "", publicKey: "" };
  let registered = false, proven = false, enrolled = false;
  const signed = (fields: unknown[], signature: string) => {
    const point = Buffer.from(phone.publicKey, "hex");
    const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    return verify("sha256", Buffer.from(JSON.stringify(fields)), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
  };
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const path = String(url).split("/api/v1")[1]!;
    const body = JSON.parse(String(init.body)) as Record<string, string>;
    const headers = new Headers(init.headers);
    calls.push(path);
    const denied = () => { refused.push(path); return Response.json({ error: "denied" }, { status: 403 }); };
    if (headers.get("Authorization") !== `Bearer ${token}`) return denied();
    if (path === "/devices/push-token") {
      registered = body.token === "ExponentPushToken[synthetic]" && body.platform === "android";
      return Response.json({ success: true, revision: body.revision });
    }
    if (path === "/auth/pairing-session") return Response.json({ handle }, { status: 201 });
    if (headers.get("X-Braavo-Pairing-Handle") !== handle) return denied();
    const possession = () => ["braavo.device-possession", 1, "ES256", intentId, sha(qrText), phone.deviceId, phone.keyId, sha(Buffer.from(phone.publicKey, "hex"))];
    switch (path.replace("/device-pairing/v1/", "")) {
      case "delegation/begin":
        phone = { deviceId: body.deviceId!, keyId: body.keyId!, publicKey: body.publicKey! };
        return Response.json({ intentId, expiresAtMs: Date.now() + 60_000 });
      case "delegation/prove":
        return signed(possession(), body.signature!) ? Response.json({ intentId, fingerprint: sha(Buffer.from(phone.publicKey, "hex")) }) : denied();
      case "destination/begin":
        if (!registered || body.intentId !== intentId) return denied();
        deliver({ kind: "pairing-challenge", challengeId, nonce }); // sent before the 202, as the platform does
        return Response.json({ challengeId, expiresAtMs: Date.now() + 60_000 }, { status: 202 });
      case "destination/prove":
        proven = body.challengeId === challengeId && body.nonce === nonce && signed(["braavo.push-destination", 1, "ES256",
          intentId, phone.deviceId, phone.keyId, challengeId, nonce], body.signature!);
        return proven ? Response.json({ deviceId: phone.deviceId, keyId: phone.keyId }) : denied();
      case "destination/revoke":
        return Response.json({ revoked: true });
      case "enroll":
        enrolled = signed(["braavo.device-pairing", 1, "ES256", "tenant1", "user1", sha(qrText), phone.deviceId, phone.keyId, true], body.signature!);
        return enrolled ? Response.json({ deviceId: phone.deviceId, keyId: phone.keyId }) : denied();
    }
    return denied();
  });
  return { fetch, calls, refused, challenge: { challengeId, nonce }, state: () => ({ proven, enrolled }) };
}

/** Stand-in for the Android key store: a fresh key per ticket, never exported. */
function keyStore() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const point = "04" + Buffer.from(x!, "base64url").toString("hex") + Buffer.from(y!, "base64url").toString("hex");
  return {
    open: (_t: string, _a: string, _u: string, done: (v: unknown) => void) => done(point),
    sign: vi.fn((_t: string, input: string, _title: string, _c: string, done: (v: unknown) => void) =>
      done(sign("sha256", Buffer.from(input), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url"))),
    close: vi.fn(),
  };
}

async function phone(setting: string | undefined, deliver: Parameters<typeof server>[0]) {
  vi.stubEnv("EXPO_PUBLIC_DESTINATION_PROOF", setting as never);
  vi.stubEnv("EXPO_PUBLIC_MOCK", "0");
  const backend = server(deliver);
  vi.stubGlobal("fetch", backend.fetch);
  const { useAppStore } = await import("./store");
  useAppStore.setState({ token, user, tenantId: "tenant1", offlineMode: false } as never);
  const push = await import("./notifications");
  expect(await push.syncPushToken(token, (await push.resolvePushTokenForSession())!)).toBe(true);
  const { approvalPhone } = await import("../components/ApprovalPhone");
  expect(await approvalPhone.start("synthetic", new AbortController().signal)).toBe(true);
  const session = approvalPhone.read()!;
  const { openPhoneKey } = await import("./phoneKey");
  const bridge = keyStore();
  const key = await openPhoneKey(bridge, session, "1".repeat(32), new AbortController().signal,
    { proof: "p", enroll: "e", cancel: "c" }, async () => {});
  const { createPairingIntake } = await import("./pairingIntake");
  const { reviewPairing } = await import("./pairingReview");
  const intake = createPairingIntake(true);
  const views: (import("./pairingReview").ReviewState | null)[] = [];
  const { deviceId, keyId, publicKey } = key;
  reviewPairing(intake, { deviceId, keyId, publicKey, userId: "user1", tenantId: "tenant1" },
    approvalPhone.pairing(session, key)!, () => session.active(), state => views.push(state));
  await intake.receive(qrText);
  views.at(-1)!.confirm!();
  return { ...backend, approvalPhone, session, bridge, push, view: () => views.at(-1) };
}
const pairing = (calls: string[]) => calls.filter(c => c.startsWith("/device-pairing")).map(c => c.replace("/device-pairing/v1/", ""));

beforeEach(() => { vi.resetModules(); native.listeners.clear(); native.scheduled.mockClear(); native.responses.mockClear(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("setting on: the challenge from the Android foreground listener is signed, proven, then the phone enrolls", async () => {
  const f = await phone("1", challenge => {
    receive(bundle(challenge, "calendar")); // a local notification with the same data is no delivery
    receive(bundle(challenge));
  });
  await vi.waitFor(() => expect(f.view()?.phase).toBe("compare"));
  expect(f.state()).toEqual({ proven: true, enrolled: false });
  expect(native.listeners.size).toBe(0);
  f.view()!.enroll!();
  await vi.waitFor(() => expect(f.session.enrolled()).toBe(true));
  expect(pairing(f.calls)).toEqual(["delegation/begin", "delegation/prove", "destination/begin", "destination/prove", "enroll"]);
  expect(f.refused).toEqual([]);
  expect(f.bridge.sign).toHaveBeenCalledTimes(3);
  // Neither shown nor routed, and no tap history was read.
  const shown = await native.handler!.handleNotification(mapNotification(bundle({ kind: "pairing-challenge", ...f.challenge }) as never));
  expect(Object.values(shown).some(Boolean)).toBe(false);
  expect(f.push.resolveNotificationRoute({ kind: "pairing-challenge", ...f.challenge })).toBeNull();
  expect(native.scheduled).not.toHaveBeenCalled();
  expect(native.responses).not.toHaveBeenCalled();
  f.approvalPhone.end();
  await vi.waitFor(() => expect(pairing(f.calls).at(-1)).toBe("destination/revoke"));
});

it("setting on: a challenge that arrives after the answer still proves the phone", async () => {
  let late: unknown;
  const f = await phone("1", challenge => { late = bundle(challenge); });
  await vi.waitFor(() => expect(pairing(f.calls)).toContain("destination/begin"));
  await new Promise(done => setTimeout(done, 20));
  expect(f.state().proven).toBe(false);
  receive(late);
  await vi.waitFor(() => expect(f.view()?.phase).toBe("compare"));
  expect(f.state().proven).toBe(true);
  f.approvalPhone.end();
});

it("setting on: a wrong nonce proves nothing and the phone does not enroll", async () => {
  const f = await phone("1", challenge => receive(bundle({ ...challenge, nonce: hex() })));
  await vi.waitFor(() => expect(f.approvalPhone.read()).toBeNull());
  expect(f.refused).toEqual(["/device-pairing/v1/destination/prove"]);
  expect(f.state()).toEqual({ proven: false, enrolled: false });
  expect(pairing(f.calls)).not.toContain("enroll");
});

it.each([undefined, "", "0", "true"])("setting %j is off: enrollment as before, no listener and no destination request", async setting => {
  const deliver = vi.fn();
  const f = await phone(setting, deliver);
  await vi.waitFor(() => expect(f.view()?.phase).toBe("compare"));
  expect(native.listeners.size).toBe(0);
  f.view()!.enroll!();
  await vi.waitFor(() => expect(f.session.enrolled()).toBe(true));
  f.approvalPhone.end();
  expect(pairing(f.calls)).toEqual(["delegation/begin", "delegation/prove", "enroll"]);
  expect(deliver).not.toHaveBeenCalled();
});
