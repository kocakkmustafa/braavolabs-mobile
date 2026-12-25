import { createHash, createPublicKey, generateKeyPairSync, randomUUID, sign, verify, type KeyObject } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE, apiFetch, setApiRefreshHook, setAuthSessionAccessor, setCallerSigner, type AuthSessionSnapshot } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { canonicalJson, installationSeed, installationUuid, isInstallationApproval, phoneProofEnabled } from "./callerStatement";
import { createPhoneInstallation, LoginWithoutId, removeInstallation, type InstallationBridge } from "./phoneInstallation";
import { bindingStatement } from "./relay-sealed-core";
import { StopNotAsked } from "./stopSigner";

// The real flow with the real api client. The server and the native store are synthetic: software keys, no device.
const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(done => setTimeout(done, 0)); };
vi.mock("react-native", () => ({ Platform: { OS: "ios" }, I18nManager: { allowRTL: vi.fn(), forceRTL: vi.fn() } }));
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: async () => null, setItem: async () => {} } }));
/** An access token of one login. */
const access = (login: string) => ["h", Buffer.from(JSON.stringify({ pushSessionId: login, n: randomUUID() })).toString("base64url"), "s"].join(".");
const half = (k: KeyObject) => {
  const { x, y } = k.export({ format: "jwk" });
  return "04" + Buffer.from(x!, "base64url").toString("hex") + Buffer.from(y!, "base64url").toString("hex");
};
const signed = (input: string, k: KeyObject) => sign("sha256", Buffer.from(input), { key: k, dsaEncoding: "ieee-p1363" }).toString("base64url");
const proves = (input: string, signature: string, pub: string) => verify("sha256", Buffer.from(input), {
  key: createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256",
    x: Buffer.from(pub.slice(2, 66), "hex").toString("base64url"), y: Buffer.from(pub.slice(66), "hex").toString("base64url") } }),
  dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));

type Pair = { keyId: string; pub: string; priv: KeyObject };
let store: Map<string, Pair>, disk: Map<string, string>, owner: AuthSessionSnapshot, changes: Set<() => void>;
let fetched: ReturnType<typeof vi.fn<typeof fetch>>, removable: boolean, login: string;
let bridge: { [K in keyof InstallationBridge]: ReturnType<typeof vi.fn<InstallationBridge[K]>> };
let phone: PhoneSession, life: AbortController, paired: { publicKey: KeyObject; privateKey: KeyObject };
let confirm: ReturnType<typeof vi.fn<NonNullable<PhoneSession["confirmInstallation"]>>>;
const device = { deviceId: "phone:" + "c".repeat(32), keyId: "key:" + "c".repeat(32) };
const at = (...scope: string[]) => scope.join(" ");
const answer = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });

const boot = () => {
  const own = createPhoneInstallation({
    api: API_BASE, bridge, owner: () => owner, ready: Promise.resolve(), sha256: async s => hex(s), uuid: randomUUID,
    subscribe: fn => { changes.add(fn); return () => changes.delete(fn); },
    storage: { getItem: async k => disk.get(k) ?? null, setItem: async (k, v) => { disk.set(k, v); }, removeItem: async k => { disk.delete(k); } },
  });
  setCallerSigner(own.sign, own.refusedProof);
  return own;
};
const become = (next: Partial<AuthSessionSnapshot>) => { owner = { ...owner, ...next }; changes.forEach(fn => fn()); };
const sent = (path: string, method = "POST") => fetched.mock.calls.filter(([url, o]) => String(url) === API_BASE + path && (o?.method ?? "GET") === method);
const header = (call: Parameters<typeof fetch>) => (call[1]!.headers as Record<string, string>)["x-braavo-caller"];
const enroll = (own: ReturnType<typeof boot>) => own.enroll(phone, "Prove", life.signal);

beforeEach(() => {
  store = new Map(); disk = new Map(); changes = new Set(); removable = true; login = randomUUID();
  owner = { token: access(login), userId: "u1", tenantId: "t1", generation: 1 };
  setAuthSessionAccessor(() => owner);
  bridge = {
    read: vi.fn<InstallationBridge["read"]>((a, t, u, done) => { const k = store.get(at(a, t, u)); done(k ? `${k.keyId}.${k.pub}` : null); }),
    create: vi.fn<InstallationBridge["create"]>((a, t, u, keyId, done) => {
      if (store.has(at(a, t, u))) return done(null);
      const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
      store.set(at(a, t, u), { keyId, pub: half(pair.publicKey), priv: pair.privateKey });
      done(half(pair.publicKey));
    }),
    sign: vi.fn<InstallationBridge["sign"]>((a, t, u, input, done) => { const k = store.get(at(a, t, u)); done(k ? signed(input, k.priv) : null); }),
    remove: vi.fn<InstallationBridge["remove"]>((a, t, u, done) => { if (removable) store.delete(at(a, t, u)); done(removable); }),
  };
  paired = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  life = new AbortController();
  confirm = vi.fn(async (input: string) => signed(input, paired.privateKey));
  phone = { userId: "u1", tenantId: "t1", generation: 1, signal: life.signal, enrolled: () => true, active: () => !life.signal.aborted,
    handle: () => "a".repeat(64), credential: () => device, confirmInstallation: confirm };
  fetched = vi.fn<typeof fetch>(async (url, o) => {
    if (o?.method === "DELETE") return answer({ status: "revoked" });
    if (!String(url).endsWith("/media/phone-installations")) return answer({ ok: true });
    const { installationId, keyId } = JSON.parse(String(o!.body));
    return answer({ installationId, keyId }, 201);
  });
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => { setCallerSigner(null); setApiRefreshHook(null); setAuthSessionAccessor(null); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

it("is off unless the switch says exactly 1, and never in the mock app", () => {
  expect(phoneProofEnabled()).toBe(false);
  vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "true");
  expect(phoneProofEnabled()).toBe(false);
  vi.stubEnv("EXPO_PUBLIC_PHONE_PROOF", "1");
  expect(phoneProofEnabled()).toBe(true);
  vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
  expect(phoneProofEnabled()).toBe(false);
});

describe("enrollment", () => {
  it("asks once, sends both signatures over the same text and counts only after the 201", async () => {
    const own = boot();
    let before: unknown = "unset";
    const real = fetched.getMockImplementation()!;
    fetched.mockImplementation(async (url, o) => { before = own.current(); return real(url, o); });
    await enroll(own);
    expect(before).toBeNull();
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.any(String), "Prove", life.signal);
    const [call] = sent("/media/phone-installations");
    const body = JSON.parse(String(call[1]!.body));
    expect(Object.keys(body).sort()).toEqual(["approval", "deviceId", "deviceKeyId", "installationId", "issuedAtMs", "keyId", "publicKey", "signature"]);
    const text = JSON.stringify(["braavo.phone-installation", 1, "ES256", "t1", "u1", device.deviceId, device.keyId,
      body.installationId, body.keyId, body.publicKey, body.issuedAtMs]);
    expect(proves(text, body.signature, body.publicKey)).toBe(true);
    expect(proves(text, body.approval, half(paired.publicKey))).toBe(true);
    expect(isInstallationApproval(text, { tenantId: "t1", userId: "u1", ...device }, body.issuedAtMs)).toBe(true);
    expect(body.installationId).toBe(installationUuid(hex(installationSeed({ tenantId: "t1", userId: "u1" }, body.publicKey))));
    expect(header(call)).toBeUndefined();
    expect(own.current()).toBe(body.installationId);
    // The next start finds it again.
    const again = boot(); await flush();
    expect(again.current()).toBe(body.installationId);
  });

  it.each([
    ["a lost reply", async () => { throw new TypeError("Network request failed"); }],
    ["a refusal", async () => answer({ error: "no" }, 409)],
    ["another answer", async () => answer({ installationId: randomUUID(), keyId: randomUUID() }, 201)],
  ])("%s ends on both sides and can start again", async (_, first) => {
    const own = boot();
    fetched.mockImplementationOnce(first as typeof fetch);
    await expect(enroll(own)).rejects.toThrow();
    const lost = JSON.parse(String(sent("/media/phone-installations")[0][1]!.body));
    expect(sent("/media/phone-installations/" + lost.installationId, "DELETE")).toHaveLength(1);
    expect([own.current(), store.size, disk.size]).toEqual([null, 0, 0]);
    await enroll(own);
    expect(own.current()).not.toBeNull();
    expect(own.current()).not.toBe(lost.installationId);
  });

  it("makes nothing without a live pairing or a login id, and leaves nothing after a refused fingerprint", async () => {
    const own = boot();
    await expect(own.enroll({ ...phone, enrolled: () => false }, "Prove", life.signal)).rejects.toThrow();
    const known = owner.token;
    owner = { ...owner, token: "synthetic" };
    await expect(enroll(own)).rejects.toBeInstanceOf(LoginWithoutId);
    owner = { ...owner, token: known };
    expect(bridge.create).not.toHaveBeenCalled();
    confirm.mockRejectedValueOnce(new StopNotAsked("Not asked"));
    await expect(enroll(own)).rejects.toBeInstanceOf(StopNotAsked);
    expect([store.size, disk.size, fetched.mock.calls.length]).toEqual([0, 0, 0]);
  });

  it("does not count when the person signs out while the server answers", async () => {
    const own = boot();
    const real = fetched.getMockImplementation()!;
    fetched.mockImplementationOnce(async (url, o) => { become({ token: null, userId: null, tenantId: null, generation: 2 }); return real(url, o); });
    await expect(enroll(own)).rejects.toThrow();
    expect([own.current(), store.size, disk.size]).toEqual([null, 0, 0]);
  });
});

describe("the proof on requests", () => {
  /** Rebuilds the signed text from what the server gets. */
  const check = (call: Parameters<typeof fetch>, operation: string, pub: string) => {
    const [version, kind, installationId, keyId, requestId, issued, signature] = header(call).split(".");
    expect([version, kind]).toEqual(["1", "phone"]);
    expect(requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/);
    expect(Math.abs(Date.now() - Number(issued))).toBeLessThan(5_000);
    const body = call[1]!.body;
    const text = JSON.stringify(["braavo.caller", 1, "ES256", operation, "t1", "u1", "phone", installationId, keyId, requestId, Number(issued),
      hex(body == null ? "null" : canonicalJson(JSON.parse(String(body))))]);
    expect(proves(text, signature, pub)).toBe(true);
    return requestId;
  };
  const only = () => [...store.values()][0].pub;

  it("signs each changing request with its own operation and body", async () => {
    const own = boot(); await enroll(own);
    const token = owner.token;
    await apiFetch("/pipelines/abc/run?x=1", { method: "POST", token, body: JSON.stringify({ b: 1, a: { d: null, c: "é" } }) });
    await apiFetch("/media/generate", { method: "POST", token, body: "{}" });
    await apiFetch("/companies/c1", { method: "DELETE", token });
    const calls = fetched.mock.calls.slice(-3);
    const ids = [check(calls[0], "POST /pipelines/abc/run?x=1", only()), check(calls[1], "media.generate", only()), check(calls[2], "DELETE /companies/c1", only())];
    expect(new Set(ids).size).toBe(3);
  });

  it("leaves reads, sign-in, pairing and computer routes alone", async () => {
    const own = boot(); await enroll(own);
    bridge.sign.mockClear();
    const token = owner.token;
    await apiFetch("/runs/r1", { token });
    for (const path of ["/auth/logout", "/device-pairing/v1/enroll", "/executor/v1/enroll"]) await apiFetch(path, { method: "POST", token, body: "{}" });
    await apiFetch("/runs/r1/stop", { method: "POST" });
    expect(bridge.sign).not.toHaveBeenCalled();
    expect(fetched.mock.calls.slice(-5).every(c => header(c) === undefined)).toBe(true);
  });

  it("makes a new proof for the retry after a renewed login", async () => {
    const own = boot(); await enroll(own);
    setApiRefreshHook(async () => { become({ token: access(login) }); return owner.token; });
    fetched.mockImplementationOnce(async () => answer({ error: "expired" }, 401));
    await apiFetch("/runs/r1/steer", { method: "POST", token: owner.token, body: "{}" });
    const [first, second] = sent("/runs/r1/steer").map(c => check(c, "POST /runs/r1/steer", only()));
    expect(first).not.toBe(second);
  });

  it("never repeats a request that the server refused for want of a proof", async () => {
    boot(); await flush();
    fetched.mockImplementation(async () => answer({ error: "Connect", code: "CALLER_IDENTITY_REQUIRED" }, 403));
    await expect(apiFetch("/runs/r1/steer", { method: "POST", token: owner.token, body: "{}" }))
      .rejects.toMatchObject({ status: 403, code: "CALLER_IDENTITY_REQUIRED" });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("no longer counts as connected after a refused proof, goes on signing, and can be connected again", async () => {
    const own = boot(); await enroll(own);
    const id = own.current()!;
    const refuse = async () => {
      fetched.mockImplementationOnce(async () => answer({ error: "Connect", code: "CALLER_IDENTITY_REQUIRED" }, 403));
      await expect(apiFetch("/runs/r1/steer", { method: "POST", token: owner.token, body: "{}" })).rejects.toMatchObject({ status: 403 });
    };
    // Refused without a proof, or for another reason: nothing is said about this key.
    bridge.sign.mockImplementationOnce((_a, _t, _u, _i, done) => done(null));
    await refuse();
    fetched.mockImplementationOnce(async () => answer({ error: "No", code: "MEDIA_ACCESS_DENIED" }, 403));
    await expect(apiFetch("/media/generate", { method: "POST", token: owner.token, body: "{}" })).rejects.toThrow();
    expect(own.current()).toBe(id);
    await refuse();
    expect([own.current(), own.held()]).toEqual([null, id]);
    await apiFetch("/runs/r1/steer", { method: "POST", token: owner.token, body: "{}" });
    check(sent("/runs/r1/steer").at(-1)!, "POST /runs/r1/steer", only());
    own.listed(randomUUID());
    expect(own.current()).toBeNull();
    own.listed(id);
    expect(own.current()).toBe(id);
    const old = header(sent("/runs/r1/steer").at(-1)!);
    await refuse();
    await enroll(own);
    expect(own.current()).not.toBe(id);
    own.refusedProof(old); // a late answer about the old key
    expect(own.current()).not.toBeNull();
  });

  it("goes without the header when the phone cannot sign, also when it never answers", async () => {
    const own = boot(); await enroll(own);
    bridge.sign.mockImplementationOnce((_a, _t, _u, _i, done) => done(null));
    await apiFetch("/runs/r1/stop", { method: "POST", token: owner.token });
    bridge.sign.mockImplementationOnce(() => { throw new Error("gone"); });
    await apiFetch("/runs/r1/stop", { method: "POST", token: owner.token });
    vi.useFakeTimers();
    bridge.sign.mockImplementationOnce(() => {});
    const late = apiFetch("/runs/r1/stop", { method: "POST", token: owner.token });
    await vi.advanceTimersByTimeAsync(3_000);
    await late;
    expect(sent("/runs/r1/stop").map(header)).toEqual([undefined, undefined, undefined]);
  });

  it("signs nothing for another login of the same person", async () => {
    const own = boot(); await enroll(own);
    bridge.sign.mockClear();
    owner = { ...owner, token: access(randomUUID()), generation: 2 };
    await apiFetch("/runs/r1/stop", { method: "POST", token: owner.token });
    expect(bridge.sign).not.toHaveBeenCalled();
  });
});

describe("the end", () => {
  it("leaves the server and the phone at sign-out", async () => {
    const own = boot(); await enroll(own);
    const id = own.current(), token = owner.token!;
    const done = own.signOut(token);
    become({ token: null, userId: null, tenantId: null, generation: 2 });
    await done; await flush();
    const [call] = sent("/media/phone-installations/" + id, "DELETE");
    expect((call[1]!.headers as Record<string, string>).Authorization).toBe("Bearer " + token);
    expect([own.current(), store.size, disk.size]).toEqual([null, 0, 0]);
  });

  it("leaves the phone when the server cannot be reached, or when the login just ends", async () => {
    const own = boot(); await enroll(own);
    fetched.mockRejectedValue(new TypeError("Network request failed"));
    await own.signOut(owner.token!); await flush();
    expect([own.current(), store.size, disk.size]).toEqual([null, 0, 0]);
  });

  it("goes at once when another login takes over, and is tried again at the next start if it could not go", async () => {
    const own = boot(); await enroll(own);
    removable = false;
    become({ token: access(randomUUID()), generation: 2 });
    expect(own.current()).toBeNull();
    await flush();
    expect(disk.size).toBe(1);
    removable = true;
    const next = boot(); await flush();
    expect([next.current(), store.size, disk.size]).toEqual([null, 0, 0]);
  });

  it("a start that was cut off is cleared on both sides", async () => {
    const own = boot(); await enroll(own);
    const id = own.current();
    const [slot, text] = [...disk][0];
    disk.set(slot, JSON.stringify({ ...JSON.parse(text), live: false }));
    const next = boot(); await flush();
    expect(sent("/media/phone-installations/" + id, "DELETE")).toHaveLength(1);
    expect([next.current(), store.size, disk.size]).toEqual([null, 0, 0]);
  });

  it("forgets what the server no longer has, and only that", async () => {
    const own = boot(); await enroll(own);
    await own.forget(randomUUID());
    expect(own.current()).not.toBeNull();
    await own.forget(own.current()!);
    expect([own.current(), store.size, disk.size]).toEqual([null, 0, 0]);
  });
});

describe("the key of a sealed session (ONY-15)", () => {
  const statement = (kid: string) => bindingStatement(kid, "A".repeat(43), "sess_" + randomUUID(), 30_900_000);

  it("is the lasting key under its own id, asks for nothing and signs only its own agreement statement", async () => {
    const own = boot();
    expect(await own.relayKey()).toBeNull();
    await enroll(own);
    confirm.mockClear();
    const key = (await own.relayKey())!;
    const [stored] = [...store.values()];
    expect(key).toMatchObject({ tenantId: "t1", userId: "u1", kid: `phone.${own.held()}.${stored.keyId}`, publicKey: stored.pub });
    const text = statement(key.kid);
    expect(proves(text, await key.sign(text), key.publicKey)).toBe(true);
    bridge.sign.mockClear();
    for (const other of [statement(`phone.${randomUUID()}.${stored.keyId}`), statement("device.x.y"), text + "\n", "[]", ""]) await expect(key.sign(other)).rejects.toThrow();
    expect(bridge.sign).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
  });

  it.each([
    ["signing out", (own: ReturnType<typeof boot>) => own.signOut(owner.token!)],
    ["another login", async () => { become({ token: access(randomUUID()) }); }],
    ["another account", async () => { become({ userId: "u2" }); }],
    ["a removal in the list", (own: ReturnType<typeof boot>) => own.forget(own.held()!)],
    ["connecting again", (own: ReturnType<typeof boot>) => enroll(own)],
  ])("%s ends it at once, and it signs nothing after that", async (_, change) => {
    const own = boot();
    await enroll(own);
    const key = (await own.relayKey())!;
    let ended = false;
    key.signal.addEventListener("abort", () => { ended = true; });
    await change(own);
    expect(ended).toBe(true);
    bridge.sign.mockClear();
    await expect(key.sign(statement(key.kid))).rejects.toThrow();
    expect(bridge.sign).not.toHaveBeenCalled();
    expect((await own.relayKey())?.kid).not.toBe(key.kid);
  });

  it("a refreshed token of the same login keeps it; a store that cannot be read gives none for now", async () => {
    const own = boot();
    await enroll(own);
    const key = (await own.relayKey())!;
    become({ token: access(login), generation: 2 });
    expect(key.signal.aborted).toBe(false);
    expect((await own.relayKey())?.kid).toBe(key.kid);
    bridge.read.mockImplementationOnce((_a, _t, _u, done) => done(false));
    expect(await own.relayKey()).toBeNull();
    expect((await own.relayKey())?.kid).toBe(key.kid);
  });

  it("a key the server does not count can be connected again and stays until then; another key's answer changes nothing", async () => {
    const own = boot();
    await enroll(own);
    const id = own.held()!;
    own.counted(randomUUID(), false);
    expect(own.current()).toBe(id);
    own.counted(id, false);
    own.counted(randomUUID(), false);
    expect(own.current()).toBeNull();
    expect(own.held()).toBe(id);
    expect((await own.relayKey())!.kid.split(".")[1]).toBe(id);
    own.counted(id, true);
    expect(own.current()).toBe(id);
    own.counted(id, false);
    await enroll(own);
    expect(own.current()).not.toBeNull();
    expect(own.current()).not.toBe(id);
  });

  it("a signature that comes back after the key has ended is not used", async () => {
    const own = boot();
    await enroll(own);
    const key = (await own.relayKey())!;
    bridge.sign.mockImplementationOnce((a, t, u, input, done) => { const k = store.get(at(a, t, u))!; become({ userId: "u2" }); done(signed(input, k.priv)); });
    await expect(key.sign(statement(key.kid))).rejects.toThrow();
  });
});

it("a removal counts only when the server confirms it", async () => {
  const id = randomUUID();
  await expect(removeInstallation("t", id)).resolves.toBeUndefined();
  for (const status of [404, 409, 500]) {
    fetched.mockImplementation(async () => answer({ error: "x" }, status));
    await expect(removeInstallation("t", id)).rejects.toMatchObject({ status });
  }
});
