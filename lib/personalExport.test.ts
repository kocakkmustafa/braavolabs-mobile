import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Directory, File, Paths } from "expo-file-system";
import { cleanInterruptedExports, exportPersonalData } from "./personalExport";
import { getAuthSessionSnapshot, useAppStore } from "./store";

const native = vi.hoisted(() => ({
  uuid: "00000000-0000-4000-8000-000000000001",
  list: vi.fn(), mkdir: vi.fn(),
  platform: { OS: "ios" }, app: { currentState: "active" },
  share: vi.fn(), pick: vi.fn(), create: vi.fn(), write: vi.fn(), remove: vi.fn(),
}));
vi.mock("./i18n", () => ({ t: (key: string) => key }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));
vi.mock("react-native", () => ({
  Platform: native.platform, AppState: native.app, Share: { share: native.share, sharedAction: "sharedAction" },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => native.uuid }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  Directory: class {
    static pickDirectoryAsync = native.pick;
    uri: string;
    constructor(root: string, name: string) { this.uri = root + "/" + name; }
    exists = true;
    create = native.mkdir;
    list() { return native.list(this.uri); }
  },
  File: class {
    uri: string;
    name: string;
    constructor(root: Directory, name: string) { this.uri = root.uri + "/" + name; this.name = name; }
    create = native.create;
    write = native.write;
    delete() { native.remove(); }
  },
}));

const fixture = {
  exportedAt: "2026-01-01T00:00:00Z", profile: { id: "user" }, tenant: { id: "tenant" },
  companyMemberships: [], approvalDecisions: [], ownedRuns: [], devices: [], activity: [],
  notificationPreferences: null, skillPublisher: null, subscription: { storeSubscriptions: [] },
};
const fetchSpy = vi.fn();
let controller: AbortController;
const run = () => exportPersonalData(getAuthSessionSnapshot(), controller.signal);
function signIn() {
  useAppStore.getState().setAuth("synthetic", "tenant", { id: "user", email: "user@example.test", name: null });
}

beforeEach(async () => {
  vi.resetAllMocks();
  await useAppStore.persist.rehydrate();
  signIn();
  controller = new AbortController();
  vi.stubGlobal("fetch", fetchSpy.mockImplementation(async () => Response.json(fixture)));
  native.platform.OS = "ios";
  native.app.currentState = "active";
  native.share.mockResolvedValue({ action: "sharedAction" });
  native.pick.mockResolvedValue({ createFile: native.create });
  native.create.mockReturnValue({ write: native.write, delete: native.remove });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("personal data export", () => {
  it("uses the authenticated GET and only hands off the private file URL on iOS", async () => {
    expect(await run()).toBe("shared");
    expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/users\/me\/export$/), expect.objectContaining({
      method: "GET", cache: "no-store", redirect: "error",
      headers: expect.objectContaining({ Authorization: "Bearer synthetic", "Cache-Control": "no-store" }),
    }));
    expect(native.write).toHaveBeenCalledExactlyOnceWith(JSON.stringify(fixture));
    expect(native.share).toHaveBeenCalledExactlyOnceWith({ url: `cache/personal-exports/braavolabs-${native.uuid}.json` });
    expect(native.remove).toHaveBeenCalledOnce();
  });

  it.each(["dismiss", "reject", "write"])("removes the iOS file on %s", async scenario => {
    if (scenario === "dismiss") native.share.mockResolvedValue({ action: "dismissedAction" });
    if (scenario === "reject") native.share.mockRejectedValue(new Error("private"));
    if (scenario === "write") native.write.mockImplementation(() => { throw new Error("full"); });
    expect(await run()).toBe(scenario === "dismiss" ? "cancelled" : "failed");
    expect(native.remove).toHaveBeenCalledOnce();
  });

  it("writes to the Android folder explicitly selected by the user", async () => {
    native.platform.OS = "android";
    expect(await run()).toBe("saved");
    expect(native.create).toHaveBeenCalledExactlyOnceWith(`braavolabs-${native.uuid}.json`, "application/json");
    expect(native.write).toHaveBeenCalledExactlyOnceWith(JSON.stringify(fixture));
    expect(native.share).not.toHaveBeenCalled();
    expect(native.remove).not.toHaveBeenCalled();
  });

  it("removes partial Android files", async () => {
    native.platform.OS = "android";
    native.write.mockImplementation(() => { throw new Error("full"); });
    expect(await run()).toBe("failed");
    expect(native.remove).toHaveBeenCalledOnce();
  });

  it.each(["cancel", "session", "blur"])("doesn't write after Android picker %s", async scenario => {
    native.platform.OS = "android";
    native.pick.mockImplementation(async () => {
      if (scenario === "cancel") throw { code: "ERR_PICKER_CANCELLED" };
      if (scenario === "session") signIn();
      if (scenario === "blur") controller.abort();
      return { createFile: native.create };
    });
    expect(await run()).toBe("cancelled");
    expect(native.create).not.toHaveBeenCalled();
  });

  it.each([{ profile: { id: "other" } }, { tenant: { id: "other" } }, { activity: null }])("rejects an invalid response %j", async changes => {
    fetchSpy.mockResolvedValue(Response.json({ ...fixture, ...changes }));
    expect(await run()).toBe("failed");
    expect(native.create).not.toHaveBeenCalled();
  });

  it.each([429, 500])("returns a safe status for %i", async status => {
    fetchSpy.mockResolvedValue(Response.json({ error: "private" }, { status }));
    expect(await run()).toBe(status === 429 ? "limited" : "failed");
    expect(native.create).not.toHaveBeenCalled();
  });

  it.each(["abort", "background", "session"])("ignores a late response after %s", async scenario => {
    const pending = run();
    if (scenario === "abort") controller.abort();
    if (scenario === "background") native.app.currentState = "background";
    if (scenario === "session") signIn();
    expect(await pending).toBe("cancelled");
    expect(native.create).not.toHaveBeenCalled();
    expect(native.share).not.toHaveBeenCalled();
  });

  it("doesn't request data without a session", async () => {
    useAppStore.getState().clearAuth();
    expect(await run()).toBe("failed");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("cleaning interrupted iOS exports", () => {
  const folder = new Directory(Paths.cache, "personal-exports");
  const filename = `braavolabs-${native.uuid}.json`;

  it("deletes only matching files in the dedicated cache and continues past failures", () => {
    const stale = new File(folder, filename);
    const failed = new File(folder, filename.replace("1.json", "2.json"));
    const remove = vi.spyOn(failed, "delete").mockImplementation(() => { throw new Error("locked"); });
    native.list.mockReturnValue([
      new File(folder, "braavolabs-other.json"), new File(folder, filename + ".bak"),
      { name: filename, delete: native.remove }, failed, stale,
    ]);
    cleanInterruptedExports();
    expect(native.list).toHaveBeenCalledExactlyOnceWith("cache/personal-exports");
    expect(remove).toHaveBeenCalledOnce();
    expect(native.remove).toHaveBeenCalledOnce();
  });

  it("never blocks boot if listing fails", () => {
    native.list.mockImplementation(() => { throw new Error("unavailable"); });
    expect(cleanInterruptedExports).not.toThrow();
    expect(native.list).toHaveBeenCalledOnce();
  });

  it("does not remove an active share", async () => {
    native.list.mockReturnValue([new File(folder, filename)]);
    native.share.mockImplementation(async () => {
      cleanInterruptedExports();
      return { action: "sharedAction" };
    });
    expect(await run()).toBe("shared");
    expect(native.mkdir).toHaveBeenCalledExactlyOnceWith({ idempotent: true });
    expect(native.list).toHaveBeenCalledOnce();
    expect(native.remove).toHaveBeenCalledOnce();
  });

  it("does not touch Android storage at startup", () => {
    native.platform.OS = "android";
    cleanInterruptedExports();
    expect(native.list).not.toHaveBeenCalled();
  });
});
