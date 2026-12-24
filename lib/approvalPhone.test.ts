import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { createApprovalPhone, PHONE_APPROVAL_SESSIONS } from "./approvalPhone";
import { setApiRefreshHook } from "./api";
import { StopNotAsked } from "./stopSigner";

vi.mock("./i18n", () => ({ t: (key: string) => key, getLocale: () => "en" }));
const send = vi.fn<typeof fetch>();
const handle = "a".repeat(64);
const form = () => new AbortController();
function setup() {
  const owner = { token: "test-only", generation: 1, tenantId: "t", userId: "u" };
  let changed = () => {};
  const phone = createApprovalPhone(() => ({ ...owner }), fn => { changed = fn; return () => { changed = () => {}; }; });
  return { phone, owner, change: () => changed() };
}
beforeEach(() => {
  vi.useFakeTimers();
  send.mockReset().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.useRealTimers(); setApiRefreshHook(null);
});

it("requires deliberate phone issuance and charges network time against the five minutes", async () => {
  expect(PHONE_APPROVAL_SESSIONS).toBe(false);
  const { phone } = setup();
  const screen = form();
  expect(phone.read()).toBeNull();
  expect(send).not.toHaveBeenCalled();
  send.mockImplementationOnce(async () => {
    vi.advanceTimersByTime(1000);
    return Response.json({ handle }, { status: 201 });
  });
  expect(await phone.start("synthetic", screen.signal)).toBe(true);
  screen.abort();
  const session = phone.read()!;
  expect(session.handle()).toBe(handle);
  expect(JSON.stringify(session)).not.toContain(handle);
  const [url, options] = send.mock.calls[0];
  expect(String(url)).toMatch(/\/auth\/pairing-session$/);
  expect(options).toMatchObject({ method: "POST", cache: "no-store", redirect: "error" });
  expect(JSON.parse(String(options?.body))).toEqual({ side: "phone", password: "synthetic" });
  expect(new Headers(options?.headers).get("authorization")).toBe("Bearer test-only");
  vi.advanceTimersByTime(298999);
  expect(phone.read()).toBe(session);
  vi.advanceTimersByTime(1);
  expect(session.handle()).toBeNull();
  expect(session.signal.aborted).toBe(true);
  expect(phone.read()).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([200, 400, 401, 403, 404, 429, 503])("does not retry or retain credentials after status %i", async status => {
  const { phone } = setup();
  const refresh = vi.fn();
  setApiRefreshHook(refresh);
  send.mockResolvedValueOnce(Response.json({ handle }, { status }));
  expect(await phone.start("synthetic", form().signal)).toBe(false);
  expect(refresh).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
  expect(phone.read()).toBeNull();
});

it.each([{}, { handle: "short" }, { handle, extra: true }, { handle: handle.toUpperCase() }])(
  "rejects an unexpected issuance body %#", async data => {
    const { phone } = setup();
    send.mockResolvedValueOnce(Response.json(data, { status: 201 }));
    expect(await phone.start("synthetic", form().signal)).toBe(false);
    expect(phone.read()).toBeNull();
  });

it.each(["userId", "tenantId", "token", "generation", "end"])("retires an issued handle on %s", async field => {
  const { phone, owner, change } = setup();
  send.mockResolvedValueOnce(Response.json({ handle }, { status: 201 }));
  await phone.start("synthetic", form().signal);
  const session = phone.read()!;
  if (field === "end") phone.end();
  else Object.assign(owner, { [field]: field === "generation" ? 2 : "new" });
  change();
  expect(phone.read()).toBeNull();
  expect(session.handle()).toBeNull();
  expect(session.signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});

it("prevents duplicate submits and ignores delayed success after cancellation", async () => {
  const { phone } = setup();
  const screen = form();
  let finish!: (response: Response) => void;
  send.mockImplementationOnce(() => new Promise(done => { finish = done; }));
  const pending = phone.start("synthetic", screen.signal);
  expect(await phone.start("synthetic", screen.signal)).toBe(false);
  screen.abort();
  finish(Response.json({ handle }, { status: 201 }));
  expect(await pending).toBe(false);
  expect(phone.read()).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not extend a phone grant while the app timer is suspended", async () => {
  const { phone } = setup();
  send.mockResolvedValueOnce(Response.json({ handle }, { status: 201 }));
  await phone.start("synthetic", form().signal);
  const session = phone.read()!;
  vi.setSystemTime(Date.now() + 300000);
  expect(session.active()).toBe(false);
  expect(session.handle()).toBeNull();
  phone.end();
});

it("retires the enrolled session when the native decision key closes", async () => {
  const { phone, owner } = setup();
  send.mockResolvedValueOnce(Response.json({ handle }, { status: 201 }));
  expect(await phone.start("synthetic", form().signal)).toBe(true);
  const session = phone.read()!;
  const binding = { deviceId: "device", keyId: "key" };
  const port = phone.pairing(session, {
    ...owner, ...binding, signal: session.signal, publicKey: "04" + "a".repeat(128),
    signES256: async () => "A".repeat(86), confirmDecision: async () => { throw Error("cancelled"); },
  })!;
  send.mockResolvedValueOnce(Response.json(binding));
  await port.enroll!("qr", "input", () => true);
  expect(session.enrolled()).toBe(true);
  await expect(session.confirmDecision!("decision", session.signal)).rejects.toThrow();
  expect(session.signal.aborted).toBe(true);
  expect(phone.read()).toBeNull();
});

it("exposes the enrolled key's artifact signer only after enrollment and retires it on failure", async () => {
  const { phone, owner } = setup();
  send.mockResolvedValueOnce(Response.json({ handle }, { status: 201 }));
  expect(await phone.start("synthetic", form().signal)).toBe(true);
  const session = phone.read()!;
  const binding = { deviceId: "device", keyId: "key" };
  const confirmArtifact = vi.fn(async (input: string) => input === "artifact" ? "A".repeat(86) : Promise.reject(Error("denied")));
  const confirmDecision = vi.fn(async () => "B".repeat(86));
  const port = phone.pairing(session, {
    ...owner, ...binding, signal: session.signal, publicKey: "04" + "a".repeat(128),
    signES256: async () => "A".repeat(86), confirmDecision, confirmArtifact,
  })!;
  await expect(session.confirmArtifact!("artifact", session.signal)).rejects.toThrow();
  expect(confirmArtifact).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json(binding));
  await port.enroll!("qr", "input", () => true);
  expect(await session.confirmArtifact!("artifact", session.signal)).toBe("A".repeat(86));
  expect(confirmDecision).not.toHaveBeenCalled();
  await expect(session.confirmArtifact!("other", session.signal)).rejects.toThrow();
  expect(session.signal.aborted).toBe(true);
  await expect(session.confirmArtifact!("artifact", session.signal)).rejects.toThrow();
  expect(confirmArtifact).toHaveBeenCalledTimes(2);
});

it("exposes the enrolled key's Stop signer only after enrollment and retires it on failure", async () => {
  const { phone, owner } = setup();
  send.mockResolvedValueOnce(Response.json({ handle }, { status: 201 }));
  expect(await phone.start("synthetic", form().signal)).toBe(true);
  const session = phone.read()!;
  const binding = { deviceId: "device", keyId: "key" };
  const confirmStop = vi.fn(async (input: string) => input === "stop" ? "A".repeat(86) : Promise.reject(Error("denied")));
  const port = phone.pairing(session, {
    ...owner, ...binding, signal: session.signal, publicKey: "04" + "a".repeat(128),
    signES256: async () => "A".repeat(86), confirmStop,
  })!;
  await expect(session.confirmStop!("stop", session.signal)).rejects.toThrow();
  expect(confirmStop).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json(binding));
  await port.enroll!("qr", "input", () => true);
  expect(await session.confirmStop!("stop", session.signal)).toBe("A".repeat(86));
  await expect(session.confirmStop!("other", session.signal)).rejects.toThrow();
  expect(session.signal.aborted).toBe(true);
  await expect(session.confirmStop!("stop", session.signal)).rejects.toThrow();
  expect(confirmStop).toHaveBeenCalledTimes(2);
});

it("exposes the enrolled key's ordered review signer only after enrollment and retires it on failure", async () => {
  const { phone, owner } = setup();
  send.mockResolvedValueOnce(Response.json({ handle }, { status: 201 }));
  expect(await phone.start("synthetic", form().signal)).toBe(true);
  const session = phone.read()!;
  const binding = { deviceId: "device", keyId: "key" };
  const confirmOrdered = vi.fn(async (input: string) => input === "review" ? "A".repeat(86) : Promise.reject(Error("denied")));
  const port = phone.pairing(session, {
    ...owner, ...binding, signal: session.signal, publicKey: "04" + "a".repeat(128),
    signES256: async () => "A".repeat(86), confirmOrdered,
  })!;
  await expect(session.confirmOrdered!("review", session.signal)).rejects.toThrow();
  expect(confirmOrdered).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json(binding));
  await port.enroll!("qr", "input", () => true);
  expect(await session.confirmOrdered!("review", session.signal)).toBe("A".repeat(86));
  await expect(session.confirmOrdered!("other", session.signal)).rejects.toThrow();
  expect(session.signal.aborted).toBe(true);
  await expect(session.confirmOrdered!("review", session.signal)).rejects.toThrow();
  expect(confirmOrdered).toHaveBeenCalledTimes(2);
});

it("exposes the enrolled key's relay signer and public key; only a refusal retires them, not a missed prompt", async () => {
  const { phone, owner } = setup();
  send.mockResolvedValueOnce(Response.json({ handle }, { status: 201 }));
  expect(await phone.start("synthetic", form().signal)).toBe(true);
  const session = phone.read()!;
  const binding = { deviceId: "device", keyId: "key" }, publicKey = "04" + "a".repeat(128);
  const confirmRelay = vi.fn(async (input: string) => {
    if (input === "unfocused") throw new StopNotAsked("Not asked");
    return input === "join" ? "A".repeat(86) : Promise.reject(Error("denied"));
  });
  const port = phone.pairing(session, { ...owner, ...binding, signal: session.signal, publicKey, signES256: async () => "A".repeat(86), confirmRelay })!;
  await expect(session.confirmRelay!("join", session.signal)).rejects.toThrow();
  expect(session.credential!()).toBeNull();
  send.mockResolvedValueOnce(Response.json(binding));
  await port.enroll!("qr", "input", () => true);
  expect(session.credential!()).toEqual({ ...binding, publicKey });
  expect(await session.confirmRelay!("join", session.signal)).toBe("A".repeat(86));
  await expect(session.confirmRelay!("unfocused", session.signal)).rejects.toBeInstanceOf(StopNotAsked);
  expect(session.signal.aborted).toBe(false);
  await expect(session.confirmRelay!("other", session.signal)).rejects.toThrow();
  expect(session.signal.aborted).toBe(true);
  expect(session.credential!()).toBeNull();
});

it("exposes the enrolled key's vouching for the lasting key only after enrollment, and keeps the session when nothing was asked", async () => {
  const { phone, owner } = setup();
  send.mockResolvedValueOnce(Response.json({ handle }, { status: 201 }));
  expect(await phone.start("synthetic", form().signal)).toBe(true);
  const session = phone.read()!;
  const binding = { deviceId: "device", keyId: "key" };
  const confirmInstallation = vi.fn(async (input: string, _title: string) => input === "own" ? "A".repeat(86)
    : Promise.reject(input === "unfocused" ? new StopNotAsked("Not asked") : Error("denied")));
  const port = phone.pairing(session, {
    ...owner, ...binding, signal: session.signal, publicKey: "04" + "a".repeat(128),
    signES256: async () => "A".repeat(86), confirmInstallation,
  })!;
  await expect(session.confirmInstallation!("own", "title", session.signal)).rejects.toThrow();
  expect(confirmInstallation).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json(binding));
  await port.enroll!("qr", "input", () => true);
  expect(await session.confirmInstallation!("own", "title", session.signal)).toBe("A".repeat(86));
  await expect(session.confirmInstallation!("unfocused", "title", session.signal)).rejects.toBeInstanceOf(StopNotAsked);
  expect(session.signal.aborted).toBe(false);
  await expect(session.confirmInstallation!("other", "title", session.signal)).rejects.toThrow();
  expect(session.signal.aborted).toBe(true);
});
