import { describe, expect, it, vi } from "vitest";
import { setApiRefreshHook } from "./api";
import { manageDevices, deviceList, trustedDevices, TRUSTED_DEVICES, type DeviceView } from "./trustedDevices";

vi.mock("./i18n", () => ({ getLocale: () => "en", t: (key: string) => key }));

// backend-pairing #615 synthetic v1.json list and revoke.
const phone = { deviceId: "phone1", keyId: "key1" };
const list = { devices: [phone] };
const empty = { devices: [] };
function setup() {
  const post = vi.fn().mockResolvedValueOnce(list);
  let view!: DeviceView;
  let current = true;
  const leave = trustedDevices(post, () => current, state => { view = state; });
  const state = () => view;
  const choose = async () => {
    await state().reload!();
    state().rows![0]!.select();
    return state().confirm!;
  };
  return { post, state, choose, leave, switchOwner: () => { current = false; } };
}

describe("MOB-10 trusted device management", () => {
  it("defaults off and waits for selection and explicit confirmation then verifies absence", async () => {
    expect(TRUSTED_DEVICES).toBe(false);
    const f = setup();
    expect(f.post).not.toHaveBeenCalled();
    const confirm = await f.choose();
    expect(f.state().selected).toEqual(phone);
    expect(f.post.mock.calls).toEqual([["list", {}]]);
    f.post.mockResolvedValueOnce(phone).mockResolvedValueOnce(empty);
    await Promise.all([confirm(), confirm()]);
    expect(f.post.mock.calls).toEqual([["list", {}], ["revoke", { ...phone, confirmed: true }], ["list", {}]]);
    expect(f.state().phase).toBe("removed");
    expect(f.state().rows).toEqual([]);
  });

  it.each(["cancel", "blur", "owner", "reselect"])("retires a retained confirmation on %s", async change => {
    const f = setup();
    const confirm = await f.choose();
    if (change === "blur") f.leave();
    if (change === "owner") f.switchOwner();
    if (change === "cancel" || change === "reselect") f.state().cancel!();
    if (change === "reselect") f.state().rows![0]!.select();
    await confirm();
    expect(f.post).toHaveBeenCalledTimes(1);
  });

  it.each([null, {}, { devices: null }, { devices: [phone, phone] },
    ...["", "bad/id", "a\n", "x".repeat(201), 2].map(deviceId => ({ devices: [{ ...phone, deviceId }] })),
    { devices: [{ ...phone, secret: "private" }] }])("fails closed on malformed or ambiguous device list %#", data => {
    expect(() => deviceList(data)).toThrow();
  });

  it.each(["missing", "mismatch", "denial", "stale", "readFailure"])("does not claim removal after %s", async failure => {
    const f = setup();
    const confirm = await f.choose();
    if (failure === "denial") f.post.mockRejectedValueOnce(new Error("private"));
    else f.post.mockResolvedValueOnce(failure === "missing" ? {} : failure === "mismatch" ? { ...phone, keyId: "other" } : phone);
    if (failure === "readFailure") f.post.mockRejectedValueOnce(new Error("private"));
    else f.post.mockResolvedValueOnce(list);
    await confirm();
    expect(f.state().phase).toBe("unknown");
    expect(f.state().rows).toBeUndefined();
    expect(JSON.stringify(f.state())).not.toContain("private");
    expect(f.post.mock.calls.filter(c => c[0] === "revoke")).toHaveLength(1);
  });

  it("does not read back into a new account", async () => {
    const f = setup();
    const confirm = await f.choose();
    f.post.mockResolvedValueOnce(phone);
    const request = confirm();
    f.switchOwner();
    await request;
    expect(f.post).toHaveBeenCalledTimes(2);
    expect(f.state().phase).toBe("loading");
  });
});

const owner = { token: "fixture", tenantId: "tenant", userId: "user", generation: 1 };
const handle = "f".repeat(64);
const send = vi.fn<typeof fetch>();
const reply = (data: unknown, status = 200) => send.mockResolvedValueOnce(Response.json(data, { status }));

async function visit(run: (f: { read(): DeviceView; leave(): void; change(): void }) => Promise<void>) {
  send.mockReset().mockRejectedValue(new Error("unexpected network"));
  vi.stubGlobal("fetch", send);
  const refresh = vi.fn(async () => "refreshed");
  setApiRefreshHook(refresh);
  let state!: DeviceView;
  let current = true;
  const leave = manageDevices(owner, () => current, next => { state = next; });
  try {
    await run({ read: () => state, leave, change() { current = false; } });
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    leave();
    vi.restoreAllMocks();
    vi.useRealTimers();
    setApiRefreshHook(null);
    vi.unstubAllGlobals();
  }
}

it("uses a separate explicit owner session and the same protected header for list, revoke and readback", () =>
  visit(async ({ read }) => {
    expect(TRUSTED_DEVICES).toBe(false);
    const start = read().authorize!;
    await start("");
    expect(send).not.toHaveBeenCalled();
    reply({ handle }, 201); reply(list); reply(phone); reply(empty);
    await Promise.all([start("password"), start("password")]);
    read().rows![0].select();
    const confirm = read().confirm!;
    await Promise.all([confirm(), confirm()]);
    expect(read().phase).toBe("removed");
    expect(JSON.stringify(read())).not.toContain(handle);
    expect(send.mock.calls).toHaveLength(4);
    expect(String(send.mock.calls[0][0])).toMatch(/\/auth\/pairing-session$/);
    const bodies = [{ side: "owner", password: "password" }, {}, { ...phone, confirmed: true }, {}];
    for (const [i, [url, opts]] of send.mock.calls.entries()) {
      expect(opts).toMatchObject({ method: "POST", cache: "no-store", redirect: "error" });
      const headers = new Headers(opts!.headers);
      expect(headers.get("authorization")).toBe("Bearer fixture");
      expect(headers.get("X-Braavo-Pairing-Handle")).toBe(i ? handle : null);
      if (i) expect(String(url).endsWith("/device-pairing/v1/" + (i === 2 ? "revoke" : "list"))).toBe(true);
      expect(String(url)).not.toContain(handle);
      expect(JSON.parse(String(opts!.body))).toEqual(bodies[i]);
    }
    const reload = read().reload!;
    read().close!();
    await reload();
    expect(send).toHaveBeenCalledTimes(4);
  }));

it.each([{}, { handle: "short" }, { handle: handle.toUpperCase() }, { handle, extra: 1 }])(
  "denies malformed owner issuance %#", data => visit(async ({ read }) => {
    reply(data, 201);
    await read().authorize!("password");
    expect(read().phase).toBe("error");
    expect(send).toHaveBeenCalledTimes(1);
  }));

it.each(["status", "extra", "denied", "mismatch", "readback", "expired"])(
  "does not retry or claim removal on %s", why => visit(async ({ read }) => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    reply({ handle }, 201);
    reply(why === "extra" ? { ...list, extra: true } : list, why === "status" ? 201 : 200);
    await read().authorize!("password");
    if (why === "extra" || why === "status") {
      expect(read().phase).toBe("error");
      expect(send).toHaveBeenCalledTimes(2);
      return;
    }
    read().rows![0].select();
    send.mockImplementationOnce(async () => {
      if (why === "expired") now = 300000;
      return Response.json(why === "mismatch" ? { ...phone, keyId: "wrong" } : phone, { status: why === "denied" ? 401 : 200 });
    });
    if (why === "readback") reply(list);
    const confirm = read().confirm!;
    await confirm();
    expect(read().phase).toBe("unknown");
    expect(read().rows).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(why === "readback" ? 4 : 3);
    await confirm();
    expect(read().authorize).toBeDefined();
    expect(send).toHaveBeenCalledTimes(why === "readback" ? 4 : 3);
  }));

it.each(["switch", "blur", "cancel", "expire"])("retires delayed owner issuance on %s", why =>
  visit(async ({ read, change, leave }) => {
    vi.useFakeTimers();
    let resolve!: (value: Response) => void;
    send.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    const done = read().authorize!("password");
    if (why === "switch") change();
    if (why === "blur") leave();
    if (why === "cancel") read().close!();
    if (why === "expire") vi.advanceTimersByTime(300000);
    if (why !== "switch") expect(send.mock.calls[0][1]?.signal?.aborted).toBe(true);
    resolve(Response.json({ handle }, { status: 201 }));
    await done;
    expect(send).toHaveBeenCalledTimes(1);
    expect(read().rows).toBeUndefined();
  }));

it("owner cancellation aborts an in-flight revoke and leaves its result unknown", () =>
  visit(async ({ read }) => {
    reply({ handle }, 201); reply(list);
    await read().authorize!("password");
    read().rows![0].select();
    send.mockImplementationOnce(() => new Promise(() => {}));
    const done = read().confirm!();
    read().close!();
    await done;
    expect(send.mock.calls[2][1]?.signal?.aborted).toBe(true);
    expect(read().phase).toBe("unknown");
    expect(send).toHaveBeenCalledTimes(3);
  }));
