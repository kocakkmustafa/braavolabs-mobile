import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Directory, File, Paths } from "expo-file-system";
import { cleanInterruptedExports, exportPersonalData, type NextPart } from "./personalExport";
import { getAuthSessionSnapshot, isAuthSessionCurrent, useAppStore } from "./store";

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
const run = (next?: NextPart) => exportPersonalData(getAuthSessionSnapshot(), controller.signal, next);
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
    expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/users\/me\/export\?paged=1$/), expect.objectContaining({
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

describe("paged personal data export", () => {
  const secret = "v4:opaque+/==";
  const next = () => ({ generation: getAuthSessionSnapshot().generation, part: 2, cursor: secret });
  const limits = { perList: 1000, truncatedLists: ["activity"] };
  const first = { ...limits, page: 1, nextCursor: secret };
  const last = { ...limits, truncatedLists: [], page: 2, nextCursor: null };

  it("exports one file per action and sends the continuation only in a private POST body", async () => {
    native.platform.OS = "android";
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first }))
      .mockResolvedValueOnce(Response.json({ ...fixture, activity: [{ id: "extra" }], exportLimits: last }));
    const result = await run();
    expect(result).toEqual(next());
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(native.create).toHaveBeenCalledWith(`braavolabs-${native.uuid}-part-1.json`, "application/json");
    expect(JSON.parse(native.write.mock.calls[0][0])).toEqual({ ...fixture, exportLimits: { ...limits, page: 1 } });
    if (typeof result === "string") throw Error("Expected continuation");
    expect(await run(result)).toBe("complete");
    expect(fetchSpy).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/users\/me\/export\/page$/), expect.objectContaining({
      method: "POST", body: JSON.stringify({ cursor: secret }), cache: "no-store", redirect: "error",
      headers: expect.objectContaining({ Authorization: "Bearer synthetic", "Cache-Control": "no-store" }),
    }));
    expect(native.create).toHaveBeenCalledWith(`braavolabs-${native.uuid}-part-2.json`, "application/json");
    expect(JSON.parse(native.write.mock.calls[1][0])).toEqual({
      ...fixture, activity: [{ id: "extra" }], exportLimits: { perList: 1000, truncatedLists: [], page: 2 },
    });
  });

  it("can read later parts with AI requests blocked, replacing the previous cursor", async () => {
    const second = { ...first, page: 2, nextCursor: "v4:another" };
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: second }))
      .mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: { ...last, page: 3 } }));
    useAppStore.getState().setOfflineMode(true);
    try {
      const third = await run(next());
      expect(third).toEqual({ ...next(), part: 3, cursor: second.nextCursor });
      if (typeof third === "string") throw Error("Expected continuation");
      expect(await run(third)).toBe("complete");
      expect(fetchSpy.mock.calls[1][1].body).toEqual(JSON.stringify({ cursor: second.nextCursor }));
      expect(JSON.stringify(native.write.mock.calls)).not.toContain("v4:");
    } finally {
      useAppStore.getState().setOfflineMode(false);
    }
  });

  it("does not mark old truncated responses complete", async () => {
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: limits }));
    expect(await run()).toBe("partial");
    expect(native.write).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ ...fixture, exportLimits: limits }));
  });

  it.each([
    { activity: new Array(1001) },
    { subscription: { storeSubscriptions: new Array(1001) } },
    { exportLimits: { ...first, truncatedLists: ["unknown"] } },
    { exportLimits: { ...first, truncatedLists: ["devices", "devices"] } },
    { exportLimits: { ...limits, perList: 1 } },
  ])("rejects an oversized list or malformed list metadata before writing %#", async fields => {
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first, ...fields }));
    expect(await run()).toBe("failed");
    expect(native.create).not.toHaveBeenCalled();
  });

  it("accepts the full page size and all six distinct list paths", async () => {
    const truncatedLists = ["companyMemberships", "approvalDecisions", "ownedRuns", "devices", "activity", "subscription.storeSubscriptions"];
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, activity: new Array(1000), exportLimits: { ...first, truncatedLists } }));
    expect(await run()).toEqual(next());
  });

  it.each([undefined, first, { ...last, page: 3 }, { ...last, nextCursor: "unexpected" },
    { ...first, page: 2 }, { ...first, page: 2, nextCursor: "" }, { ...first, page: 2, nextCursor: "x".repeat(8193) },
    { ...first, page: 2, nextCursor: null }])("rejects inconsistent continuation metadata %#", async exportLimits => {
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits }));
    expect(await run(next())).toBe("failed");
    expect(native.create).not.toHaveBeenCalled();
  });

  it.each([[400, "expired"], [429, "slowDown"], [500, "failed"]] as const)("maps continuation HTTP %i safely", async (status, outcome) => {
    fetchSpy.mockResolvedValueOnce(Response.json({ error: secret }, { status }));
    expect(await run(next())).toBe(outcome);
    expect(native.create).not.toHaveBeenCalled();
  });

  it("refuses to send a cursor from a former sign-in", async () => {
    const stale = next();
    signIn();
    expect(await run(stale)).toBe("cancelled");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(["first", "last"])("preserves a successful %s share when cleanup must retry on launch", async part => {
    const isFirst = part === "first";
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: isFirst ? first : last }));
    native.remove.mockImplementationOnce(() => { throw new Error("locked"); });
    expect(await run(isFirst ? undefined : next())).toEqual(isFirst ? next() : "complete");
    expect(native.share).toHaveBeenCalledOnce();
    expect(native.remove).toHaveBeenCalledOnce();

    const folder = new Directory(Paths.cache, "personal-exports");
    native.list.mockReturnValue([new File(folder, `braavolabs-${native.uuid}-part-${isFirst ? 1 : 2}.json`)]);
    cleanInterruptedExports();
    expect(native.remove).toHaveBeenCalledTimes(2);
  });

  it("discards a continuation on a session change during iOS sharing", async () => {
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first }));
    native.share.mockImplementationOnce(async () => { signIn(); return { action: "sharedAction" }; });
    expect(await run()).toBe("cancelled");
    expect(native.remove).toHaveBeenCalledOnce();
  });

  // Execute the screen's actual event handlers with synthetic hooks and native I/O.
  function mount() {
    const path = "../app/settings/export-data.tsx";
    const file = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const screen = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "ExportDataScreen")!;
    const code = ts.transpileModule(screen.getText(file), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element",
    } }).outputText;
    const state: unknown[] = [], refs: Array<{ current: unknown }> = [];
    const labels: string[] = [];
    const announce = vi.fn();
    let controls: { cancel?: () => void; live?: string; action?: string; loading?: boolean };
    let slot = 0, ref = 0;
    let press!: () => Promise<void>, blur!: () => void, focus!: () => void;
    const render = runInNewContext(code + "\nExportDataScreen;", {
      exports: {}, AbortController, AccessibilityInfo: { announceForAccessibility: announce }, exportPersonalData, getAuthSessionSnapshot, isAuthSessionCurrent,
      useTheme: () => ({ colors: {} }), Platform: native.platform,
      useAppStore: (select: (s: ReturnType<typeof useAppStore.getState>) => unknown) => select(useAppStore.getState()),
      useT: () => (key: string, vars?: { part: number }) => vars ? key + vars.part : key,
      useState: (initial: unknown) => {
        const i = slot++;
        if (!(i in state)) state[i] = initial;
        return [state[i], (value: unknown) => { state[i] = value; }];
      },
      useRef: (value: unknown) => refs[ref++] ??= { current: value },
      useCallback: (fn: unknown) => fn,
      useFocusEffect: (setup: () => () => void) => { focus = () => { blur = setup(); }; blur ??= setup(); },
      ...Object.fromEntries(["View", "Text", "Button", "ScrollView", "GlassCard", "BackHeader", "MeshBackground"].map(x => [x, x])),
      element: (type: string, props: { onPress: typeof press; variant?: string; accessibilityLiveRegion?: string; accessibilityLabel?: string; loading?: boolean }, child: string) => {
        if (type === "Button" && !props.variant) {
          press = props.onPress;
          controls.loading = props.loading;
          controls.action = props.accessibilityLabel ?? child;
        }
        if (type === "Button" && props.variant === "ghost") controls.cancel = props.onPress;
        if (type === "Text" && props.accessibilityLiveRegion === "polite") controls.live = child;
        if (typeof child === "string") labels.push(child);
      },
    });
    return () => {
      slot = ref = labels.length = 0;
      controls = {};
      render();
      return { press, blur, focus, labels: [...labels], announce, ...controls };
    };
  }

  it.each(["ios", "android"])("keeps the %s button name stable while the live region reports progress", async os => {
    native.platform.OS = os;
    const render = mount();
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first }))
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: last }));
    for (const [action, live] of [
      ["export.title", "export.progress1"],
      ["export.next2", "export.progress2"],
      ["export.retry2", "export.progress2"],
    ]) {
      const idle = render();
      expect(idle.action).toBe(action);
      const pending = idle.press();
      const busy = render();
      expect(busy).toMatchObject({ action, live, loading: true });
      expect(busy.labels.filter(label => label === live)).toHaveLength(1);
      await pending;
    }
    expect(render().live).toBe("export.complete");
  });

  it("starts fresh after returning without reviving the previous part", async () => {
    const render = mount();
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first }));
    await render().press();
    const previous = render();
    previous.blur();
    previous.focus();
    await previous.press();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const fresh = render();
    expect(fresh.action).toBe("export.title");
    await fresh.press();
    expect(render().live).toBe("export.shared");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("ignores cancellation from the previous attempt while retrying", async () => {
    const render = mount();
    const pending = render().press();
    const cancel = render().cancel!;
    cancel();
    await pending;
    const retry = render().press();
    cancel();
    await retry;
    expect(render().live).toBe("export.shared");
  });

  it.each(["advance", "blur", "expire"])("retires old export actions after %s", async change => {
    const render = mount();
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first }));
    await render().press();
    const part = render();
    if (change === "blur") part.blur();
    else {
      fetchSpy.mockResolvedValueOnce(change === "expire"
        ? Response.json({}, { status: 400 })
        : Response.json({ ...fixture, exportLimits: last }));
      await part.press();
    }
    await part.press();
    expect(fetchSpy).toHaveBeenCalledTimes(change === "blur" ? 1 : 2);
  });

  it("announces progress, cancellation, retry and legacy iOS share without exposing data", async () => {
    const render = mount();
    const { press, announce } = render();
    const pending = press();
    const busy = render();
    expect(busy.loading).toBe(true);
    expect(busy.labels).toContain("export.cancel1");
    busy.cancel!();
    await pending;
    expect(render().labels).toEqual(expect.arrayContaining(["export.cancelled1", "export.retry1"]));
    expect(native.share).not.toHaveBeenCalled();
    await render().press();
    expect(render().labels).toContain("export.shared");
    expect(render().labels).not.toContain("export.complete");
    expect(announce.mock.calls.flat()).toEqual(["export.progress1", "export.cancelled1", "export.progress1", "export.shared"]);
  });

  it("updates one persistent TalkBack region through progress, throttling, retry and legacy save", async () => {
    native.platform.OS = "android";
    const render = mount();
    fetchSpy.mockResolvedValueOnce(Response.json({}, { status: 429 }));
    const initial = render();
    expect(initial.live).toBe("");
    const pending = initial.press();
    expect(render().live).toBe("export.progress1");
    await pending;
    expect(render().live).toBe("export.limited");
    expect(render().labels).toContain("export.retry1");
    await render().press();
    expect(render().live).toBe("export.saved");
    expect(initial.announce).not.toHaveBeenCalled();
  });

  it("keeps the Android continuation after a rate limit and cancelled folder selection", async () => {
    native.platform.OS = "android";
    const render = mount();
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first }))
      .mockResolvedValueOnce(Response.json({}, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: last }))
      .mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: last }));
    await render().press();
    expect(render().live).toBe("export.partDone1 export.more");
    await render().press();
    expect(render().live).toBe("export.slowDown");
    expect(render().labels).toContain("export.retry2");
    native.pick.mockRejectedValueOnce({ code: "ERR_PICKER_CANCELLED" });
    await render().press();
    expect(render().live).toBe("export.cancelled2");
    expect(render().labels).toContain("export.retry2");
    await render().press();
    expect(render().live).toBe("export.complete");
    expect(render().labels).toContain("export.title");
    expect(fetchSpy.mock.calls.slice(1).map(([, init]) => init.body)).toEqual(Array(3).fill(JSON.stringify({ cursor: secret })));
  });

  it("announces a legacy partial export without claiming completion", async () => {
    const render = mount();
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: limits }));
    await render().press();
    expect(render().announce).toHaveBeenLastCalledWith("export.partial");
    expect(render().labels).not.toContain("export.complete");
  });

  it("suppresses duplicate taps, retries the same part, then clears it after the last share", async () => {
    const render = mount();
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first }))
      .mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: last }))
      .mockResolvedValueOnce(Response.json({}, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: last }));
    const start = render().press;
    await Promise.all([start(), start()]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(render().labels).toContain("export.partDone1 export.more");
    expect(render().announce).toHaveBeenLastCalledWith("export.partDone1 export.more");
    native.share.mockResolvedValueOnce({ action: "dismissedAction" });
    await render().press();
    expect(render().labels).toContain("export.retry2");
    expect(render().announce).toHaveBeenLastCalledWith("export.cancelled2");
    await render().press();
    expect(render().labels).toContain("export.retry2");
    expect(render().announce).toHaveBeenLastCalledWith("export.failed2");
    await render().press();
    expect(fetchSpy.mock.calls.slice(1).map(([, init]) => init.body)).toEqual(Array(3).fill(JSON.stringify({ cursor: secret })));
    expect(render().labels).toEqual(expect.arrayContaining(["export.complete", "export.title"]));
    expect(render().labels.join(" ")).not.toContain("export.more");
    expect(render().announce).toHaveBeenLastCalledWith("export.complete");
    expect(JSON.stringify(render().announce.mock.calls)).not.toContain(secret);
  });

  it.each(["expired", "session", "blur"])("drops old progress on %s", async reason => {
    const render = mount();
    fetchSpy.mockResolvedValueOnce(Response.json({ ...fixture, exportLimits: first }))
      .mockResolvedValueOnce(Response.json({}, { status: 400 }));
    await render().press();
    const part = render();
    expect(part.labels).toContain("export.next2");
    const pending = part.press();
    if (reason === "session") signIn();
    if (reason === "blur") part.blur();
    await pending;
    if (reason === "expired") expect(render().labels).toContain("export.expired");
    else {
      expect(render().labels).not.toContain("export.expired");
      expect(part.announce).toHaveBeenLastCalledWith("export.progress2");
      expect(render().live).toBe("");
    }
    expect(render().labels).toContain("export.title");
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
      { name: filename, delete: native.remove }, failed, stale, new File(folder, filename.replace(".json", "-part-12.json")),
      new File(folder, filename.replace(".json", "-part-invalid.json")),
    ]);
    cleanInterruptedExports();
    expect(native.list).toHaveBeenCalledExactlyOnceWith("cache/personal-exports");
    expect(remove).toHaveBeenCalledOnce();
    expect(native.remove).toHaveBeenCalledTimes(2);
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
