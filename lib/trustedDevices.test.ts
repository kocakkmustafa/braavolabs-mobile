import { describe, expect, it, vi } from "vitest";
import { setApiRefreshHook } from "./api";
import { devicePost, deviceList, trustedDevices, TRUSTED_DEVICES, type DeviceView } from "./trustedDevices";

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

it("uses authenticated v1 POST and does not replay revocation after refresh", async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json(list)).mockResolvedValueOnce(Response.json({}, { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  setApiRefreshHook(async () => "refreshed");
  try {
    let state!: DeviceView;
    const leave = trustedDevices(devicePost(() => "fixture"), () => true, next => { state = next; });
    await state.reload!();
    state.rows![0]!.select();
    await state.confirm!();
    expect(state.phase).toBe("unknown");
    expect(fetcher.mock.calls).toHaveLength(2);
    for (const [index, action] of ["list", "revoke"].entries()) {
      const [url, opts] = fetcher.mock.calls[index]!;
      expect(url.endsWith("/device-pairing/v1/" + action)).toBe(true);
      expect(opts.method).toBe("POST");
      expect(opts.headers.Authorization).toBe("Bearer fixture");
      expect(JSON.parse(opts.body)).toEqual(index === 0 ? {} : { ...phone, confirmed: true });
    }
    leave();
  } finally {
    setApiRefreshHook(null);
    vi.unstubAllGlobals();
  }
});
