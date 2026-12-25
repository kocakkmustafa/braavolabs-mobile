import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./i18n", () => ({ t: (key: string) => key }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));

let client: typeof import("./api");
let app: typeof import("./store");
let decision: typeof import("./aiConsentDecision");
let notice: typeof import("./accountDeletionNotice");
let fetchSpy: ReturnType<typeof vi.fn>;
type Screen = "DeleteAccountScreen" | "AIConsentSheet" | "AIDataScreen";
type Element = { type: string; props: Record<string, any>; children: unknown[] };
type ConsentResult = Awaited<ReturnType<typeof client.api.setAiConsent>>;
type DeleteResult = Awaited<ReturnType<typeof client.api.deleteAccount>>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
function response(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as Response;
}
function signIn(owner: "A" | "B", consent: string | null = null) {
  app.useAppStore.getState().setAuth(owner, `tenant-${owner}`, { id: owner, email: `${owner}@example.invalid`, name: owner }, `refresh-${owner}`);
  app.useAppStore.getState().setAiConsentAt(consent);
  app.useAppStore.getState().setConsentSheetVisible(true);
  app.useAppStore.getState().setChatMessages([{ id: owner, role: "assistant", text: `private-${owner}`, at: 1 }]);
}
function compile(path: string, name: Screen | "useDisclosureLink" | "AIConsentGate") {
  const source = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declarations = source.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === name ||
    ts.isVariableStatement(node) && node.declarationList.declarations.some(value => value.name.getText(source) === "AI_PROVIDERS"));
  return ts.transpileModule(declarations.map(node => node.getText(source)).join("\n"), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element",
  } }).outputText;
}
function startProfileRead() {
  const profile = deferred<Awaited<ReturnType<typeof client.api.me>>>();
  vi.spyOn(client.api, "me").mockReturnValueOnce(profile.promise);
  runInNewContext(compile("../app/_layout.tsx", "AIConsentGate") + "\nAIConsentGate()", {
    ...decision, api: client.api, useAppStore: (select: (state: ReturnType<typeof app.useAppStore.getState>) => unknown) => select(app.useAppStore.getState()),
    getAuthSessionSnapshot: app.getAuthSessionSnapshot, isAuthSessionCurrent: app.isAuthSessionCurrent,
    useEffect: (effect: () => void) => effect(), AIConsentSheet: "AIConsentSheet", element: () => null,
  });
  return async (aiConsentAt: string | null) => {
    profile.resolve({ aiConsentAt } as Awaited<ReturnType<typeof client.api.me>>);
    await profile.promise;
    await Promise.resolve();
  };
}
const disclosure = compile("./useDisclosureLink.ts", "useDisclosureLink");
const code = {
  DeleteAccountScreen: compile("../app/settings/delete-account.tsx", "DeleteAccountScreen"),
  AIConsentSheet: compile("../components/AIConsentSheet.tsx", "AIConsentSheet"),
  AIDataScreen: compile("../app/settings/ai-data.tsx", "AIDataScreen"),
};
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("children" in value)) return [];
  const node = value as Element;
  return [node, ...node.children.flatMap(elements)];
}

// Execute the actual component and event closures, using REAL persisted Zustand
// and API methods. Only RN primitives/hook scheduling are controlled. Delayed
// method results isolate the API-resolve -> consumer-commit boundary.
function screen(name: Screen) {
  const values: unknown[] = name === "DeleteAccountScreen" ? [{ generation: app.getAuthSessionSnapshot().generation, text: "DELETE" }, false, null] : [];
  const writes: Array<{ slot: number; value: unknown }> = [];
  const refs: Array<{ current: any }> = [];
  const effects: Array<{ deps: unknown[]; cleanup?: () => void }> = [];
  let pendingEffects: Array<() => void> = [];
  let stateSlot = 0;
  let refSlot = 0;
  let effectSlot = 0;
  const replace = vi.fn();
  const alert = vi.fn();
  const blurListeners = new Set<() => void>();
  const navigation = {
    isFocused: () => true,
    addListener: (_event: string, callback: () => void) => {
      blurListeners.add(callback);
      return () => { blurListeners.delete(callback); };
    },
  };
  const showNotice = vi.fn(notice.showAccountDeletionNotice);
  const context = {
    exports: {} as Record<string, () => Element>,
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: new Proxy({}, { get: () => "#000" }) }), useReducedMotion: () => true,
    useT: () => (key: string) => key, t: (key: string) => key, formatDate: (value: string) => value,
    errorMessage: () => "delete-safe-error", openExternalUrl: vi.fn(), AI_PROVIDERS: "source provider fixture",
    useNavigation: () => navigation,
    router: { replace, back: vi.fn() }, Alert: { alert }, showAccountDeletionNotice: showNotice,
    ...decision,
    useConsentDecision: Object.assign(
      (select: (s: ReturnType<typeof decision.useConsentDecision.getState>) => boolean) => select(decision.useConsentDecision.getState()),
      { getState: decision.useConsentDecision.getState },
    ),
    api: client.api, SessionChangedError: client.SessionChangedError,
    // Session/cleanup ordering is exercised on the non-Apple path; the iOS Apple
    // re-authorization branch (F04) is covered in deleteAccountTruth.test.ts.
    Platform: { OS: "android" }, reauthorizeAppleForDeletion: vi.fn(async () => null),
    useAppStore: (select: (state: ReturnType<typeof app.useAppStore.getState>) => unknown) => select(app.useAppStore.getState()),
    getAuthSessionSnapshot: app.getAuthSessionSnapshot, isAuthSessionCurrent: app.isAuthSessionCurrent,
    useState: (initial: unknown) => {
      const slot = stateSlot++;
      if (!(slot in values)) values[slot] = initial;
      return [values[slot], (value: unknown) => { values[slot] = value; writes.push({ slot, value }); }];
    },
    useRef: (initial: unknown) => refs[refSlot++] ?? (refs[refSlot - 1] = { current: initial }),
    useEffect: (effect: () => void | (() => void), deps: unknown[] = []) => {
      const slot = effectSlot++;
      if (!effects[slot] || deps.some((value, index) => !Object.is(value, effects[slot].deps[index]))) {
        pendingEffects.push(() => {
          effects[slot]?.cleanup?.();
          const cleanup = effect();
          effects[slot] = { deps, cleanup: typeof cleanup === "function" ? cleanup : undefined };
        });
      }
    },
    ...Object.fromEntries(["Modal", "KeyboardAvoidingView", "ScrollView", "Text", "View", "Button", "GlassCard", "Icon", "Input", "Pressable",
      "BackHeader", "MeshBackground"].map(value => [value, value])),
  };
  Object.assign(context.useAppStore, { subscribe: app.useAppStore.subscribe, getState: app.useAppStore.getState });
  runInNewContext(disclosure + "\n" + code[name], context);
  const render = () => {
    stateSlot = 0; refSlot = 0; effectSlot = 0; pendingEffects = [];
    return context.exports[name === "AIConsentSheet" ? name : "default"]();
  };
  const current = () => {
    let tree = render();
    const scheduled = pendingEffects;
    scheduled.forEach(effect => effect());
    if (scheduled.length) tree = render();
    const button = elements(tree).find(node => name === "DeleteAccountScreen"
      ? node.type === "Pressable" && Object.hasOwn(node.props, "disabled")
      : node.type === "Button" && node.children.some(child => child === "consent.grant" || child === "consent.revoke"))!;
    return { tree, button };
  };
  current();
  return { current, open: context.openExternalUrl, blur: () => blurListeners.forEach(listener => listener()), writes, values, replace, alert, showNotice,
    submit: () => current().button.props.onPress() as Promise<void>,
    unmount: () => effects.forEach(effect => effect.cleanup?.()),
  };
}

beforeEach(async () => {
  vi.resetModules();
  client = await import("./api");
  app = await import("./store");
  decision = await import("./aiConsentDecision");
  notice = await import("./accountDeletionNotice");
  await app.useAppStore.persist.rehydrate();
  notice.dismissAccountDeletionNotice();
  signIn("A");
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  client.setApiRefreshHook(null);
  client.setAuthSessionAccessor?.(null);
  client.setOfflineModeAccessor(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("delete and consent consumers retain the initiating session at commit", () => {
  const surfaces: Screen[] = ["DeleteAccountScreen", "AIConsentSheet", "AIDataScreen"];
  it.each(surfaces.flatMap(name => (["B login", "logout", "unmount"] as const).map(boundary => ({ name, boundary }))))(
    "$name ignores an already resolved A success after $boundary", async ({ name, boundary }) => {
      const late = deferred<DeleteResult & ConsentResult>();
      vi.spyOn(client.api, name === "DeleteAccountScreen" ? "deleteAccount" : "setAiConsent").mockImplementationOnce(() => late.promise);
      const view = screen(name);
      const pending = view.submit();
      // Resolve first, then cross the boundary before the queued consumer runs.
      late.resolve({ success: true, appleAccessRemovalRequired: true, aiConsentAt: "private-A-consent" });
      if (boundary === "B login") signIn("B", "consent-B");
      else if (boundary === "logout") app.useAppStore.getState().clearAuth();
      else view.unmount();
      const expected = app.useAppStore.getState();
      const writes = view.writes.length;
      await pending;
      expect(app.useAppStore.getState()).toEqual(expected);
      expect(view.writes).toHaveLength(writes);
      expect(view.replace).not.toHaveBeenCalled();
      expect(view.showNotice).not.toHaveBeenCalled();
      expect(notice.useAccountDeletionNotice.getState().appleAccessRemovalRequired).toBeNull();
    });

  it.each(["B login", "logout", "unmount and new A login"] as const)("late A consent withdrawal cannot revoke the next owner's grant after %s", async boundary => {
    signIn("A", "consent-A");
    const late = deferred<ConsentResult>();
    const update = vi.spyOn(client.api, "setAiConsent").mockImplementationOnce(() => late.promise);
    const view = screen("AIDataScreen");
    const pending = view.submit();
    expect(update).toHaveBeenCalledExactlyOnceWith("A", false);
    late.resolve({ aiConsentAt: null });
    if (boundary === "B login") signIn("B", "consent-B");
    else if (boundary === "logout") app.useAppStore.getState().clearAuth();
    else { view.unmount(); signIn("A", "new-A"); }
    const expected = app.useAppStore.getState();
    await pending;
    expect(app.useAppStore.getState()).toEqual(expected);
  });

  it.each(["same session", "rotated token", "newer grant", "invalid response"])(
    "settles a withdrawal after leaving settings for %s", async boundary => {
      signIn("A", "2026-12-15T12:00:00Z");
      const late = deferred<ConsentResult>();
      vi.spyOn(client.api, "setAiConsent").mockReturnValueOnce(late.promise);
      const view = screen("AIDataScreen");
      const pending = view.submit();
      view.unmount();
      if (boundary === "rotated token") app.useAppStore.setState({ token: "rotated" });
      if (boundary === "newer grant") app.useAppStore.getState().setAiConsentAt("2026-12-16T00:00:00Z");
      const before = app.useAppStore.getState();
      const writes = view.writes.length;
      late.resolve(boundary === "invalid response" ? {} as ConsentResult : { aiConsentAt: null });
      await pending;
      const revoked = boundary === "same session" || boundary === "rotated token";
      expect(app.useAppStore.getState()).toEqual({ ...before, aiConsentAt: revoked ? null : before.aiConsentAt });
      expect(view.writes).toHaveLength(writes);
      expect(view.alert).not.toHaveBeenCalled();
      expect(decision.useConsentDecision.getState().owner).toBeNull();
    },
  );

  it.each([null, "2026-12-15T12:00:00Z"])("ignores stale settings presses after blur with grant %s", async consent => {
    signIn("A", consent);
    const view = screen("AIDataScreen");
    const press = view.current().button.props.onPress;
    const update = vi.spyOn(client.api, "setAiConsent").mockResolvedValue({ aiConsentAt: null });
    view.blur();
    await press();
    expect(update).not.toHaveBeenCalled();
    await view.submit();
    expect(update).toHaveBeenCalledOnce();
  });

  it("does not present a late settings error over a different screen", async () => {
    const view = screen("AIDataScreen");
    const gate = deferred<ConsentResult>();
    vi.spyOn(client.api, "setAiConsent").mockReturnValueOnce(gate.promise);
    const pending = view.submit();
    view.blur();
    gate.reject(new Error("late"));
    await pending;
    expect(view.alert).not.toHaveBeenCalled();
  });

  it.each(surfaces.flatMap(name => (["B login", "unmount"] as const).map(boundary => ({ name, boundary }))))(
    "$name suppresses old A error/finally writes after $boundary", async ({ name, boundary }) => {
      const late = deferred<DeleteResult & ConsentResult>();
      vi.spyOn(client.api, name === "DeleteAccountScreen" ? "deleteAccount" : "setAiConsent").mockImplementationOnce(() => late.promise);
      const view = screen(name);
      const pending = view.submit();
      late.reject(new client.ApiError(401, "private A failure"));
      if (boundary === "B login") signIn("B", "consent-B");
      else view.unmount();
      const expected = app.useAppStore.getState();
      const writes = view.writes.length;
      await pending;
      expect(app.useAppStore.getState()).toEqual(expected);
      expect(view.writes).toHaveLength(writes);
      expect(view.alert).not.toHaveBeenCalled();
      expect(view.replace).not.toHaveBeenCalled();
    });

  it.each([true, false])("preserves current DELETE confirmation, notice and cleanup order: Apple=%s", async apple => {
    fetchSpy.mockResolvedValue(response({ success: true, appleAccessRemovalRequired: apple }));
    const view = screen("DeleteAccountScreen");
    expect(view.current().button.props.disabled).toBe(false);
    await view.submit();
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ confirm: "DELETE" });
    expect(app.useAppStore.getState().token).toBeNull();
    expect(view.showNotice).toHaveBeenCalledExactlyOnceWith(apple);
    expect(view.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
    expect(view.showNotice.mock.invocationCallOrder[0]).toBeLessThan(view.replace.mock.invocationCallOrder[0]);
    expect(view.values[1]).toBe(false);
  });

  it.each(["AIConsentSheet", "AIDataScreen"] as const)("%s retries only the privacy link without changing consent", async name => {
    const view = screen(name);
    const privacy = elements(view.current().tree).find(node => node.children.includes("consent.privacyLink"))!;
    expect(privacy).toBeDefined();
    view.open.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await Promise.all([privacy.props.onPress(), privacy.props.onPress()]);
    expect(view.open).toHaveBeenCalledExactlyOnceWith("https://braavolabs.com/privacy");
    expect(view.alert).toHaveBeenCalledExactlyOnceWith("consent.privacyLink", "common.linkFailed", [
      { text: "common.cancel", style: "cancel" },
      { text: "common.retry", onPress: expect.any(Function) },
    ]);
    const retry = view.alert.mock.calls[0][2][1].onPress;
    await retry();
    await retry();
    expect(view.open).toHaveBeenCalledTimes(2);
    expect(view.open.mock.calls[1]).toEqual(view.open.mock.calls[0]);
    expect(view.alert).toHaveBeenCalledOnce();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(app.useAppStore.getState()).toMatchObject({ aiConsentAt: null, consentSheetVisible: true });
  });

  it.each(["AIConsentSheet", "AIDataScreen"] as const)("%s ignores a delayed privacy failure after leaving and returning", async name => {
    const view = screen(name);
    const privacy = () => elements(view.current().tree).find(node => node.children.includes("consent.privacyLink"))!;
    const gate = deferred<boolean>();
    view.open.mockReturnValueOnce(gate.promise).mockResolvedValue(true);
    const press = privacy().props.onPress;
    const pending = press();
    if (name === "AIConsentSheet") {
      app.useAppStore.getState().setConsentSheetVisible(false);
      app.useAppStore.getState().setConsentSheetVisible(true);
    } else view.blur();
    await privacy().props.onPress();
    gate.resolve(false);
    await pending;
    await press();
    expect(view.alert).not.toHaveBeenCalled();
    expect(view.open).toHaveBeenCalledTimes(2);
    const current = privacy().props.onPress;
    signIn("B");
    await current();
    expect(view.open).toHaveBeenCalledTimes(2);
    expect(fetchSpy).not.toHaveBeenCalled();
    view.unmount();
  });

  it.each(["AIConsentSheet", "AIDataScreen"] as const)("%s accepts one grant across both controls until confirmation", async name => {
    const gate = deferred<ConsentResult>();
    const update = vi.spyOn(client.api, "setAiConsent").mockReturnValue(gate.promise);
    const view = screen(name);
    const other = screen(name === "AIConsentSheet" ? "AIDataScreen" : "AIConsentSheet");
    const press = view.current().button.props.onPress;
    const pending = [press(), press(), other.submit()];
    gate.resolve({ aiConsentAt: "2026-12-17T00:00:00Z" });
    await Promise.all(pending);
    await press();
    expect(update).toHaveBeenCalledExactlyOnceWith("A", true);
  });

  it.each(["AIConsentSheet", "AIDataScreen"] as const)("%s refuses missing or malformed confirmation and permits retry", async name => {
    const view = screen(name);
    for (const result of [{}, { aiConsentAt: null }, { aiConsentAt: " " }, { aiConsentAt: true }, { aiConsentAt: "false" }, { aiConsentAt: "2026-02-30T00:00:00Z" }]) {
      fetchSpy.mockResolvedValueOnce(response(result));
      await view.submit();
      expect(app.useAppStore.getState()).toMatchObject({ aiConsentAt: null, consentSheetVisible: true });
      expect(view.current().button.props.loading).toBe(false);
    }
    fetchSpy.mockResolvedValueOnce(response({ aiConsentAt: "2026-12-17T00:00:00Z" }));
    await view.submit();
    expect(app.useAppStore.getState().aiConsentAt).toBe("2026-12-17T00:00:00Z");
  });

  it("does not reinstate revoked consent from an earlier profile read", async () => {
    signIn("A", "2026-12-15T00:00:00Z");
    const deliver = startProfileRead();
    fetchSpy.mockResolvedValue(response({ aiConsentAt: null }));
    await screen("AIDataScreen").submit();
    await deliver("2026-12-15T00:00:00Z");
    expect(app.useAppStore.getState().aiConsentAt).toBeNull();
  });

  it("does not reopen the prompt after a settings grant when an older profile arrives", async () => {
    const deliver = startProfileRead();
    fetchSpy.mockResolvedValue(response({ aiConsentAt: "2026-12-15T00:00:00Z" }));
    await screen("AIDataScreen").submit();
    await deliver(null);
    expect(app.useAppStore.getState()).toMatchObject({ aiConsentAt: "2026-12-15T00:00:00Z", consentSheetVisible: false });
  });

  it.each(["invalid", "2026-12-15T00:00:00Z"])("validates initial profile consent %s", async value => {
    app.useAppStore.getState().setConsentSheetVisible(false);
    await startProfileRead()(value);
    expect(app.useAppStore.getState()).toMatchObject(value === "invalid"
      ? { aiConsentAt: null, consentSheetVisible: true }
      : { aiConsentAt: value, consentSheetVisible: false });
  });

  it("requires an explicit null before reporting successful withdrawal", async () => {
    signIn("A", "2026-12-15T00:00:00Z");
    const view = screen("AIDataScreen");
    for (const result of [{}, { aiConsentAt: "2026-12-16T00:00:00Z" }]) {
      fetchSpy.mockResolvedValueOnce(response(result));
      await view.submit();
      expect(app.useAppStore.getState().aiConsentAt).toBe("2026-12-15T00:00:00Z");
    }
    expect(view.alert).toHaveBeenCalledTimes(2);
  });

  it("rejects a retired grant even on a new login with the same token", async () => {
    const view = screen("AIConsentSheet");
    const press = view.current().button.props.onPress;
    signIn("B");
    signIn("A");
    fetchSpy.mockResolvedValueOnce(response({ aiConsentAt: "old" }));
    await press();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("cannot grant after Not now or close the sheet during a pending grant", async () => {
    const view = screen("AIConsentSheet");
    const { tree, button } = view.current();
    const close = elements(tree).find(n => n.children.includes("consent.notNow"))!.props.onPress;
    close();
    const update = vi.spyOn(client.api, "setAiConsent").mockResolvedValue({ aiConsentAt: "stale" });
    await button.props.onPress();
    expect(update).not.toHaveBeenCalled();
    app.useAppStore.getState().setConsentSheetVisible(true);
    const gate = deferred<ConsentResult>();
    update.mockReturnValueOnce(gate.promise);
    const pending = view.submit();
    view.current().tree.props.onRequestClose();
    expect(app.useAppStore.getState().consentSheetVisible).toBe(true);
    gate.resolve({ aiConsentAt: "2026-12-16T03:00:00Z" });
    await pending;
  });

  it.each(["AIConsentSheet", "AIDataScreen"] as const)("%s still grants the current owner's consent", async name => {
    fetchSpy.mockResolvedValue(response({ aiConsentAt: "2026-12-15T01:00:00Z" }));
    const view = screen(name);
    await view.submit();
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ granted: true });
    expect(app.useAppStore.getState().aiConsentAt).toBe("2026-12-15T01:00:00Z");
    expect(app.useAppStore.getState().consentSheetVisible).toBe(false);
    expect(view.current().button.props.loading).toBe(false);
  });

  it("still withdraws current-owner consent", async () => {
    signIn("A", "consent-A");
    fetchSpy.mockResolvedValue(response({ aiConsentAt: null }));
    const view = screen("AIDataScreen");
    await view.submit();
    expect(JSON.parse(fetchSpy.mock.calls[0][1].body)).toEqual({ granted: false });
    expect(app.useAppStore.getState().aiConsentAt).toBeNull();
    expect(view.current().button.props.loading).toBe(false);
  });

  it.each(["A", "B"] as const)("requires new confirmation after a new login as %s", async owner => {
    const view = screen("DeleteAccountScreen");
    const old = view.current();
    signIn(owner);
    await old.button.props.onPress();
    const next = view.current();
    expect(next.button.props.disabled).toBe(true);
    expect(elements(next.tree).find(n => n.type === "Input")!.props.value).toBe("");
    await next.button.props.onPress();
    expect(fetchSpy).not.toHaveBeenCalled();
    elements(next.tree).find(n => n.type === "Input")!.props.onChangeText("DELETE");
    fetchSpy.mockResolvedValueOnce(response({ success: true }));
    await view.submit();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("dispatches only once for two same-frame deletion presses", async () => {
    const view = screen("DeleteAccountScreen");
    const press = view.current().button.props.onPress;
    fetchSpy.mockResolvedValue(response({ success: true }));
    await Promise.all([press(), press()]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("ignores a queued delete press after the confirmation is cleared", async () => {
    const view = screen("DeleteAccountScreen");
    const old = view.current();
    elements(old.tree).find(n => n.type === "Input")!.props.onChangeText("");
    await old.button.props.onPress();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a current offline DELETE failure keeps confirmation/auth and permits retry", async () => {
    fetchSpy.mockRejectedValueOnce(new Error("synthetic transport failure"));
    const view = screen("DeleteAccountScreen");
    const auth = app.useAppStore.getState();
    await view.submit();
    expect(app.useAppStore.getState()).toEqual(auth);
    expect(view.values).toEqual([{ generation: app.getAuthSessionSnapshot().generation, text: "DELETE" }, false, "delete-safe-error"]);
    expect(view.replace).not.toHaveBeenCalled();
    expect(view.showNotice).not.toHaveBeenCalled();
    fetchSpy.mockResolvedValueOnce(response({ success: true }));
    await view.submit();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(view.replace).toHaveBeenCalledExactlyOnceWith("/(auth)/login");
  });

  it.each(["AIConsentSheet", "AIDataScreen"] as const)("%s keeps a current failed grant retryable", async name => {
    fetchSpy.mockRejectedValueOnce(new Error("synthetic transport failure"));
    const view = screen(name);
    const auth = app.useAppStore.getState();
    await view.submit();
    expect(app.useAppStore.getState()).toEqual(auth);
    expect(view.current().button.props.loading).toBe(false);
    expect(view.alert).toHaveBeenCalledTimes(name === "AIDataScreen" ? 1 : 0);
    fetchSpy.mockResolvedValueOnce(response({ aiConsentAt: "2026-12-16T02:00:00Z" }));
    await view.submit();
    expect(app.useAppStore.getState().aiConsentAt).toBe("2026-12-16T02:00:00Z");
  });

  it.each(["AIConsentSheet", "AIDataScreen"] as const)("%s lets B start a grant and protects its busy state from A's old finally", async name => {
    const a = deferred<ConsentResult>();
    const b = deferred<ConsentResult>();
    const update = vi.spyOn(client.api, "setAiConsent").mockImplementationOnce(() => a.promise).mockImplementationOnce(() => b.promise);
    const view = screen(name);
    const first = view.submit();
    signIn("B");
    const second = view.submit();
    expect(update.mock.calls).toEqual([["A", true], ["B", true]]);
    const writes = view.writes.length;
    a.resolve({ aiConsentAt: "private-A-consent" });
    await first;
    expect(view.writes).toHaveLength(writes);
    expect(view.current().button.props.loading).toBe(true);
    expect(app.useAppStore.getState().aiConsentAt).toBeNull();
    b.resolve({ aiConsentAt: "2026-12-16T04:00:00Z" });
    await second;
    expect(view.current().button.props.loading).toBe(false);
    expect(app.useAppStore.getState().aiConsentAt).toBe("2026-12-16T04:00:00Z");
  });

  it.each(surfaces)("%s rejects an already retired render closure before API dispatch", async name => {
    const method = vi.spyOn(client.api, name === "DeleteAccountScreen" ? "deleteAccount" : "setAiConsent").mockResolvedValue({ success: true, aiConsentAt: "bad" });
    const view = screen(name);
    const oldAction = view.current().button.props.onPress;
    signIn("B", "consent-B");
    await oldAction();
    expect(method).not.toHaveBeenCalled();
    expect(app.useAppStore.getState().token).toBe("B");
    expect(app.useAppStore.getState().aiConsentAt).toBe("consent-B");
  });
});
