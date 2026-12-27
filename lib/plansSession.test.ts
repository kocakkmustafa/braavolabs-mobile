import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { plansEmptyState } from "./plansView";
import { PlanNotForSaleError, type PlanSale } from "./planSale";

vi.mock("./i18n", () => ({ t: (key: string) => key }));
vi.mock("./secureStorage", () => ({ secureStorage: {
  getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined),
} }));

let app: typeof import("./store");
let client: typeof import("./api");
type Element = { type: string; props: Record<string, any>; children: unknown[] };
const pkg = { identifier: "individual", productId: "com.braavolabs.individual.monthly", priceLabel: "TRY 10", period: "monthly", tier: "INDIVIDUAL" };
const restored = { effectiveTier: "INDIVIDUAL", manualReviewCases: [], finishPending: false, retryRequired: false, attentionRequired: false };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
function signIn(owner: "A" | "B") {
  app.useAppStore.getState().setAuth(owner, `tenant-${owner}`, { id: owner, email: `${owner}@example.invalid`, name: owner }, `refresh-${owner}`);
}
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("children" in value)) return [];
  const node = value as Element;
  return [node, ...node.children.flatMap(elements)];
}
function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(text).join(" ");
  return value && typeof value === "object" && "children" in value ? text(value.children) : "";
}
function compile() {
  const path = "../app/settings/plans.tsx";
  const source = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const names = ["PlansScreen", "authoritativePriceSummary", "restoreFeedbackKeys", "planSaleLines"];
  const code = source.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? "")).map(node => node.getText(source)).join("\n");
  return ts.transpileModule(code, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, jsxFactory: "element",
  } }).outputText;
}

// Real Plans JSX/event closures and real Zustand session generation. Native
// StoreKit/Play, React scheduling and their deferred results are synthetic.
async function screen(options: { pendingConnection?: Promise<string>; retryable?: boolean; os?: "ios" | "android"; seats?: boolean; status?: "READY" | "UNAVAILABLE"; offerings?: unknown[]; pendingOfferings?: Promise<unknown[]>; sale?: PlanSale | Promise<PlanSale> } = {}) {
  const { os = "ios", status = "READY", offerings = [pkg] } = options;
  const values: unknown[] = [];
  const refs: Array<{ current: any }> = [];
  const writes: Array<{ slot: number; value: unknown }> = [];
  const effects: Array<{ deps: unknown[]; cleanup?: () => void }> = [];
  let pendingEffects: Array<() => void> = [];
  let stateSlot = 0, refSlot = 0, effectSlot = 0;
  const purchasePackage = vi.fn().mockResolvedValue({ receiptTier: "INDIVIDUAL", effectiveTier: "INDIVIDUAL" });
  const restorePurchases = vi.fn().mockResolvedValue(restored);
  const readPlanSale = vi.fn().mockImplementation(async () => options.sale ?? { kind: "open" });
  const takeUpPurchase = vi.fn().mockResolvedValue(false);
  let foreground = (_state: string) => {};
  const announce = vi.fn();
  let focused = true;
  let blur = () => {};
  const navigation = {
    isFocused: () => focused,
    addListener: (event: string, callback: () => void) => {
      if (event === "blur") blur = callback;
      return () => { blur = () => {}; };
    },
  };
  const context = {
    useNavigation: () => navigation, announceCommand: announce,
    Error, setTimeout, clearTimeout, Alert: { alert: vi.fn() },
    exports: {} as Record<string, () => Element>,
    element: (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useTheme: () => ({ colors: new Proxy({}, { get: () => "#000" }) }),
    useT: () => (key: string, args?: Record<string, unknown>) => args?.tier ?? args?.date ? `${key}:${args?.tier ?? args?.date}` : key,
    Platform: { OS: os }, radii: {}, plansEmptyState, STORE_SUBSCRIPTIONS_URL: "https://apps.apple.com/account/subscriptions",
    seatsOffered: () => options.seats === true,
    canRetryIapConnection: () => options.retryable === true,
    openExternalUrl: vi.fn(), ensureIapReady: vi.fn().mockResolvedValue(options.pendingConnection ?? status), listOfferings: vi.fn().mockImplementation(() => options.pendingOfferings ?? Promise.resolve(offerings)),
    planSaleHere: readPlanSale, takeUpPurchase, PlanNotForSaleError, formatDate: (iso: string) => iso,
    AppState: { addEventListener: (_event: string, callback: (state: string) => void) => { foreground = callback; return { remove: () => { foreground = () => {}; } }; } },
    purchasePackage, restorePurchases, SessionChangedError: client.SessionChangedError,
    useAppStore: (select: (state: ReturnType<typeof app.useAppStore.getState>) => unknown) => select(app.useAppStore.getState()),
    getAuthSessionSnapshot: app.getAuthSessionSnapshot, isAuthSessionCurrent: app.isAuthSessionCurrent,
    useState: (initial: unknown) => {
      const slot = stateSlot++;
      if (!(slot in values)) values[slot] = initial;
      return [values[slot], (value: unknown) => { values[slot] = typeof value === "function" ? value(values[slot]) : value; writes.push({ slot, value }); }];
    },
    useRef: (initial: unknown) => refs[refSlot++] ?? (refs[refSlot - 1] = { current: initial }),
    useEffect: (effect: () => void | (() => void), deps: unknown[] = []) => {
      const slot = effectSlot++;
      if (!effects[slot] || deps.length !== effects[slot].deps.length || deps.some((value, index) => !Object.is(value, effects[slot].deps[index]))) {
        pendingEffects.push(() => {
          effects[slot]?.cleanup?.();
          const cleanup = effect();
          effects[slot] = { deps, cleanup: typeof cleanup === "function" ? cleanup : undefined };
        });
      }
    },
    ...Object.fromEntries(["View", "Text", "ScrollView", "Pressable", "LinearGradient", "GlassCard", "Button", "Icon", "MeshBackground", "BackHeader", "Skeleton", "TierCard", "FeatureBullet", "SeatsCard"].map(name => [name, name])),
  };
  runInNewContext(compile(), context);
  function render(flushEffects = true) {
    stateSlot = 0; refSlot = 0; effectSlot = 0; pendingEffects = [];
    let tree = context.exports.default();
    if (flushEffects && pendingEffects.length) {
      const scheduled = pendingEffects;
      scheduled.forEach(effect => effect());
      tree = render(false);
    }
    return tree;
  }
  render();
  const expectStarted = () => expect(status === "READY" && !options.pendingConnection ? context.listOfferings : context.ensureIapReady).toHaveBeenCalledOnce();
  if (vi.isFakeTimers()) {
    // waitFor advances fake time, which would shift the retry boundary.
    await vi.advanceTimersByTimeAsync(0);
    expectStarted();
  } else await vi.waitFor(expectStarted);
  await Promise.resolve();
  function controls(flushEffects = true) {
    const tree = render(flushEffects);
    const nodes = elements(tree);
    return { tree,
      purchase: nodes.find(node => node.type === "TierCard")!.props.onPress as () => Promise<void>,
      restore: nodes.find(node => node.props.accessibilityLabel === "plans.restorePurchases")!.props.onPress as () => Promise<void>,
    };
  }
  // Settled render for static states (no offering to tap), after store promises flush.
  async function settled() {
    await new Promise(resolve => setTimeout(resolve, 0));
    return { tree: render(false), openExternalUrl: context.openExternalUrl as ReturnType<typeof vi.fn> };
  }
  return { render, readPlanSale, takeUpPurchase, foreground: () => foreground("active"), announce, alert: context.Alert.alert, blur: () => { focused = false; blur(); }, focus: () => { focused = true; }, listOfferings: context.listOfferings, ensureIapReady: context.ensureIapReady, controls, settled, writes, purchasePackage, restorePurchases, unmount: () => effects.forEach(effect => effect.cleanup?.()) };
}

beforeEach(async () => {
  vi.resetModules();
  client = await import("./api");
  app = await import("./store");
  await app.useAppStore.persist.rehydrate();
  signIn("A");
});
afterEach(() => {
  client.setApiRefreshHook(null); client.setAuthSessionAccessor(null); client.setOfflineModeAccessor(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe("Plans operation and feedback ownership", () => {
  it.each(["purchase", "restore"] as const)("ignores old %s presses across blur and return", async action => {
    const form = await screen();
    const stale = form.controls()[action];
    form.blur();
    await stale();
    form.focus();
    await stale();
    const dispatch = action === "purchase" ? form.purchasePackage : form.restorePurchases;
    expect(dispatch).not.toHaveBeenCalled();
    await form.controls()[action]();
    expect(dispatch).toHaveBeenCalledOnce();
  });

  /** The one function among the arguments. */
  const dispatchCheck = (args: unknown[]) => args.find(arg => typeof arg === "function") as () => void;

  it.each(["purchase", "restore"] as const)("withdraws pending %s permission before native dispatch on blur", async action => {
    const form = await screen();
    const dispatch = action === "purchase" ? form.purchasePackage : form.restorePurchases;
    const pending = form.controls()[action]();
    const check = dispatchCheck(dispatch.mock.calls[0]);
    expect(typeof check).toBe("function");
    expect(check).not.toThrow();
    form.blur();
    form.focus();
    expect(check).toThrow();
    await pending;
    expect(form.announce).not.toHaveBeenCalled();
  });

  it.each(["purchase", "restore"] as const)("silently releases %s if the visit expires before dispatch", async action => {
    const form = await screen();
    const dispatch = action === "purchase" ? form.purchasePackage : form.restorePurchases;
    dispatch.mockImplementationOnce(async (...args: unknown[]) => {
      form.blur();
      form.focus();
      dispatchCheck(args)();
      throw new Error("dispatch should have been revoked");
    });
    await form.controls()[action]();
    expect(text(form.controls().tree)).not.toMatch(/purchaseFailed|restoredRetryRequired/);
    await form.controls()[action]();
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(form.announce).toHaveBeenCalledOnce();
  });

  it.each(["purchase", "restore"] as const)("revokes pending %s on account change before effects", async action => {
    const form = await screen();
    const pending = form.controls()[action]();
    const dispatch = action === "purchase" ? form.purchasePackage : form.restorePurchases;
    signIn("B");
    expect(dispatchCheck(dispatch.mock.calls[0])).toThrow();
    await pending;
    expect(form.announce).not.toHaveBeenCalled();
  });

  it.each(["purchase", "restore"] as const)("keeps current-session %s success", async action => {
    const form = await screen();
    await form.controls()[action]();
    expect(text(form.controls().tree)).toContain(action === "purchase" ? "plans.purchaseSuccess:INDIVIDUAL" : "plans.restoredOk");
  });

  it("marks restore busy and announces all feedback exactly once", async () => {
    const form = await screen();
    const restore = () => elements(form.controls().tree).find(n => n.props.accessibilityLabel === "plans.restorePurchases")!;
    const gate = deferred<typeof restored>();
    form.restorePurchases.mockReturnValueOnce(gate.promise);
    const pending = form.controls().restore();
    const state = restore().props.accessibilityState;
    gate.resolve({ ...restored, retryRequired: true });
    await pending;
    expect(state).toEqual({ busy: true, disabled: true });
    expect(restore().props.accessibilityState).toEqual({ busy: false, disabled: false });
    expect(form.announce).toHaveBeenCalledExactlyOnceWith("plans.restoredOk\nplans.restoredRetryRequired");
  });

  it.each(["purchase", "restore"] as const)("announces safe feedback for %s failures", async action => {
    const form = await screen();
    (action === "purchase" ? form.purchasePackage : form.restorePurchases).mockRejectedValueOnce(new Error("private store detail"));
    await form.controls()[action]();
    expect(form.announce).toHaveBeenCalledExactlyOnceWith(action === "purchase" ? "plans.purchaseFailed" : "plans.restoredRetryRequired");
  });

  it("keeps late restore feedback visible without interrupting another visit", async () => {
    const form = await screen();
    const pending = form.controls().restore();
    form.blur();
    await pending;
    expect(text(form.controls().tree)).toContain("plans.restoredOk");
    expect(form.announce).not.toHaveBeenCalled();
  });

  it("does not claim an active plan when a verified receipt has no effective entitlement", async () => {
    const form = await screen();
    form.purchasePackage.mockResolvedValueOnce({ receiptTier: "INDIVIDUAL", effectiveTier: null });
    await form.controls().purchase();
    expect(text(form.controls().tree)).toContain("plans.purchaseNeedsAttention");
    expect(text(form.controls().tree)).not.toContain("plans.purchaseSuccess");
  });

  it("uses the effective Team entitlement instead of the Individual receipt tier", async () => {
    const form = await screen();
    form.purchasePackage.mockResolvedValueOnce({ receiptTier: "INDIVIDUAL", effectiveTier: "TEAM" });
    await form.controls().purchase();
    expect(text(form.controls().tree)).toContain("plans.purchaseSuccess:TEAM");
  });

  it("handles a restore rejection with safe retry feedback and releases the button", async () => {
    const form = await screen();
    form.restorePurchases.mockRejectedValueOnce(new Error("private native failure"));
    await expect(form.controls().restore()).resolves.toBeUndefined();
    const tree = form.controls().tree;
    expect(text(tree)).toContain("plans.restoredRetryRequired");
    expect(text(tree)).not.toContain("private native failure");
    expect(elements(tree).find(node => node.props.accessibilityLabel === "plans.restorePurchases")!.props.disabled).toBe(false);
  });

  it.each(["purchase", "restore"] as const)("dispatches only one operation when %s and the other button are tapped before rerender", async first => {
    const form = await screen();
    const late = deferred<any>();
    (first === "purchase" ? form.purchasePackage : form.restorePurchases).mockReturnValueOnce(late.promise);
    const buttons = form.controls();
    const pending = buttons[first]();
    const duplicate = buttons[first]();
    const opposite = buttons[first === "purchase" ? "restore" : "purchase"]();
    const calls = form.purchasePackage.mock.calls.length + form.restorePurchases.mock.calls.length;
    late.resolve(first === "purchase" ? { receiptTier: "INDIVIDUAL", effectiveTier: "INDIVIDUAL" } : restored);
    await Promise.allSettled([pending, duplicate, opposite]);
    expect(calls).toBe(1);
  });

  it.each((["purchase", "restore"] as const).flatMap(action => (["B login", "logout", "unmount"] as const).map(boundary => ({ action, boundary }))))(
    "ignores late $action completion after $boundary", async ({ action, boundary }) => {
      const form = await screen();
      const late = deferred<any>();
      (action === "purchase" ? form.purchasePackage : form.restorePurchases).mockReturnValueOnce(late.promise);
      const pending = form.controls()[action]();
      if (boundary === "B login") signIn("B");
      else if (boundary === "logout") app.useAppStore.getState().clearAuth();
      else form.unmount();
      const writes = form.writes.length;
      late.resolve(action === "purchase" ? { receiptTier: "INDIVIDUAL", effectiveTier: "INDIVIDUAL" } : restored);
      await pending;
      expect(form.announce).not.toHaveBeenCalled();
      expect(form.writes).toHaveLength(writes);
    },
  );

  it.each(["purchase", "restore"] as const)("ignores late %s failure after another account signs in", async action => {
    const form = await screen();
    const late = deferred<any>();
    (action === "purchase" ? form.purchasePackage : form.restorePurchases).mockReturnValueOnce(late.promise);
    const pending = form.controls()[action]();
    signIn("B");
    const writes = form.writes.length;
    late.reject(new Error("private A store error"));
    await expect(pending).resolves.toBeUndefined();
    expect(form.writes).toHaveLength(writes);
  });

  it("keeps a localized user cancellation silent", async () => {
    const form = await screen();
    form.purchasePackage.mockRejectedValueOnce(Object.assign(new Error("İşlem iptal edildi"), { code: "user-cancelled" }));
    await form.controls().purchase();
    expect(form.announce).not.toHaveBeenCalled();
    expect(text(form.controls().tree)).not.toContain("plans.purchaseFailed");
  });

  it("does not hide unrelated failures mentioning cancellation", async () => {
    const form = await screen();
    form.purchasePackage.mockRejectedValueOnce(new Error("Unable to cancel verification"));
    await form.controls().purchase();
    expect(text(form.controls().tree)).toContain("plans.purchaseFailed");
  });

  it.each(["missing entitlement", "retry", "mixed", "active", "none"])("styles feedback by outcome: %s", async mode => {
    const form = await screen();
    if (mode === "missing entitlement") {
      form.purchasePackage.mockResolvedValueOnce({ effectiveTier: null });
      await form.controls().purchase();
    } else {
      form.restorePurchases.mockResolvedValueOnce({
        ...restored, effectiveTier: mode === "active" || mode === "mixed" ? "INDIVIDUAL" : null,
        retryRequired: mode === "retry" || mode === "mixed",
      });
      await form.controls().restore();
    }
    const card = elements(form.controls().tree).find(n => n.type === "GlassCard" && n.props.tint);
    expect(card?.props.tint).toBe(mode === "active" || mode === "none" ? "#000" : "#0000F");
  });

  it("does not infer checkout cancellation from a verification error message", async () => {
    const form = await screen();
    form.purchasePackage.mockRejectedValueOnce(new Error("Purchase canceled"));
    await form.controls().purchase();
    expect(text(form.controls().tree)).toContain("plans.purchaseFailed");
  });

  it("keeps cancellation silent and allows a later operation", async () => {
    const form = await screen();
    form.purchasePackage.mockRejectedValueOnce(Object.assign(new Error("User cancelled"), { code: "user-cancelled" }));
    await form.controls().purchase();
    expect(form.announce).not.toHaveBeenCalled();
    expect(text(form.controls().tree)).not.toContain("plans.purchaseFailed");
    await form.controls().restore();
    expect(text(form.controls().tree)).toContain("plans.restoredOk");
  });

  it("an old completion cannot settle a new account's in-flight UI", async () => {
    const form = await screen();
    const old = deferred<any>(), current = deferred<any>();
    form.restorePurchases.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const pendingA = form.controls().restore();
    signIn("B");
    form.render();
    await settle(); // B's own answer about the plan
    const pendingB = form.controls().restore();
    const writes = form.writes.length;
    old.resolve(restored);
    await pendingA;
    expect(form.writes).toHaveLength(writes);
    expect(text(form.controls().tree)).toContain("plans.restoring");
    current.resolve({ ...restored, effectiveTier: null, retryRequired: true });
    await pendingB;
    expect(text(form.controls().tree)).toContain("plans.restoredRetryRequired");
    expect(text(form.controls().tree)).not.toContain("plans.restoredOk");
  });

  it("a refusal for the account before does not take the answer from the new one", async () => {
    const form = await screen();
    const old = deferred<any>();
    form.purchasePackage.mockReturnValueOnce(old.promise);
    const pending = form.controls().purchase();
    signIn("B");
    form.render();
    await settle();
    old.reject(new PlanNotForSaleError({ kind: "unread" }));
    await pending;
    expect(() => form.controls()).not.toThrow(); // still offers the plan to B
  });

  it("hides old feedback on the first new-owner render before passive effects", async () => {
    const form = await screen();
    await form.controls().restore();
    expect(text(form.controls().tree)).toContain("plans.restoredOk");
    signIn("B");
    expect(text(form.render(false))).not.toContain("plans.restoredOk");
  });

  it("does not start billing from a detached A callback after B signs in", async () => {
    const form = await screen();
    const old = form.controls();
    signIn("B");
    await old.purchase(); await old.restore();
    expect(form.purchasePackage).not.toHaveBeenCalled();
    expect(form.restorePurchases).not.toHaveBeenCalled();
  });

  it("uses the same owner's current access token after rotation", async () => {
    const form = await screen();
    const old = form.controls();
    app.useAppStore.setState({ token: "rotated-A" });
    await old.restore();
    expect(form.restorePurchases).toHaveBeenCalledExactlyOnceWith("rotated-A", "ios", expect.any(Function), expect.objectContaining({ userId: expect.any(String) }));
  });
});

// BRA-256: render-level proof of the empty states, using the real Plans JSX.
describe("Plans empty states never send the user to the web", () => {
  const storeButton = (tree: unknown) => elements(tree).find(node => node.type === "Button" && node.props.icon === "open_in_new");
  const links = (tree: unknown) => elements(tree).filter(node => node.props.accessibilityRole === "link").length;

  it.each(["openBilling", "manageSubscription", "eulaTerms", "privacyPolicy"])(
    "offers one explicit retry for a failed %s link", async label => {
      const form = await screen({ status: "UNAVAILABLE" });
      const { tree, openExternalUrl } = await form.settled();
      const link = elements(tree).find(n => (n.type === "Button" || n.type === "Pressable") && text(n).includes("plans." + label))!;
      openExternalUrl.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const pending = link.props.onPress();
      link.props.onPress();
      await pending;
      expect(openExternalUrl).toHaveBeenCalledOnce();
      expect(form.alert).toHaveBeenCalledExactlyOnceWith("plans." + label, "common.linkFailed", [
        { text: "common.cancel", style: "cancel" },
        { text: "common.retry", onPress: expect.any(Function) },
      ]);
      const retry = form.alert.mock.calls[0][2][1].onPress;
      await retry();
      await retry();
      expect(openExternalUrl).toHaveBeenCalledTimes(2);
      expect(openExternalUrl.mock.calls[1]).toEqual(openExternalUrl.mock.calls[0]);
      expect(form.alert).toHaveBeenCalledOnce();
      expect(form.purchasePackage).not.toHaveBeenCalled();
      expect(form.restorePurchases).not.toHaveBeenCalled();
    },
  );

  it.each(["blur", "login", "unmount"])("drops late link failure after %s", async boundary => {
    const form = await screen({ status: "UNAVAILABLE" });
    const { tree, openExternalUrl } = await form.settled();
    const gate = deferred<boolean>();
    openExternalUrl.mockReturnValueOnce(gate.promise);
    const press = storeButton(tree)!.props.onPress;
    const pending = press();
    if (boundary === "blur") { form.blur(); form.focus(); }
    if (boundary === "login") signIn("B");
    if (boundary === "unmount") form.unmount();
    gate.resolve(false);
    await pending;
    await press();
    expect(form.alert).not.toHaveBeenCalled();
    expect(openExternalUrl).toHaveBeenCalledOnce();
  });

  it.each(["blur", "login"])("does not let the prior visit lock links after %s", async boundary => {
    const form = await screen({ status: "UNAVAILABLE" });
    const { tree, openExternalUrl } = await form.settled();
    const old = deferred<boolean>();
    const fresh = deferred<boolean>();
    openExternalUrl.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const first = storeButton(tree)!.props.onPress();
    if (boundary === "blur") { form.blur(); form.focus(); }
    else signIn("B");
    const press = storeButton(form.render())!.props.onPress;
    const second = press();
    expect(openExternalUrl).toHaveBeenCalledTimes(2);
    old.resolve(false);
    await first;
    press();
    expect(openExternalUrl).toHaveBeenCalledTimes(2);
    expect(form.alert).not.toHaveBeenCalled();
    fresh.resolve(false);
    await second;
    expect(form.alert).toHaveBeenCalledOnce();
    const retry = form.alert.mock.calls[0][2][1].onPress;
    form.blur();
    form.focus();
    await retry();
    expect(openExternalUrl).toHaveBeenCalledTimes(2);
  });

  it("iOS with IAP ready and an offering still shows the tier card, auto-renew legal and manage link", async () => {
    const form = await screen();
    const { tree } = await form.settled();
    expect(elements(tree).some(node => node.type === "TierCard")).toBe(true);
    expect(text(tree)).toContain("plans.autoRenewDisclaimer");
    expect(links(tree)).toBe(3);
    expect(storeButton(tree)).toBeUndefined();
  });

  it.each(["connection", "catalogue"])("announces delayed %s actions once per attempt", async phase => {
    vi.useFakeTimers();
    const connecting = phase === "connection";
    const form = await screen(connecting
      ? { pendingConnection: deferred<string>().promise }
      : { pendingOfferings: deferred<unknown[]>().promise });
    await vi.advanceTimersByTimeAsync(11999);
    form.render();
    expect(form.announce).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    form.render();
    form.render();
    expect(form.announce).toHaveBeenCalledExactlyOnceWith(connecting
      ? "plans.unavailableTitle. plans.openBilling"
      : "plans.title. common.retry");
    if (!connecting) {
      retryButton(form.render())!.props.onPress();
      form.render();
      await vi.advanceTimersByTimeAsync(12000);
      form.render();
      expect(form.announce).toHaveBeenCalledTimes(2);
    }
  });

  it.each(["blur", "login", "restore", "restore before render"])("does not interrupt %s with a late retry announcement", async boundary => {
    vi.useFakeTimers();
    const form = await screen({ pendingOfferings: deferred<unknown[]>().promise });
    const gate = deferred<typeof restored>();
    const restore = elements(form.render()).find(n => n.props.accessibilityLabel === "plans.restorePurchases")!;
    form.restorePurchases.mockReturnValueOnce(gate.promise);
    const pending = boundary.startsWith("restore") ? restore.props.onPress() : undefined;
    if (boundary === "blur") { form.blur(); form.focus(); }
    if (boundary === "login") signIn("B");
    await vi.advanceTimersByTimeAsync(12000);
    if (boundary !== "restore before render") form.render();
    expect(form.announce).not.toHaveBeenCalled();
    gate.resolve(restored);
    await pending;
    form.render();
    if (boundary.startsWith("restore")) expect(form.announce).toHaveBeenCalledExactlyOnceWith("plans.restoredOk");
  });

  it("shows subscription management during a stalled iOS connection and accepts late readiness", async () => {
    vi.useFakeTimers();
    const connection = deferred<string>();
    const form = await screen({ pendingConnection: connection.promise });
    await vi.advanceTimersByTimeAsync(11999);
    expect(storeButton(form.render())).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    const stalled = form.render();
    expect(text(stalled)).toContain("plans.unavailableTitle");
    expect(storeButton(stalled)).toBeDefined();
    expect(text(stalled)).not.toContain("common.retry");
    expect(elements(stalled).find(n => n.props.accessibilityLabel === "plans.restorePurchases")!.props.disabled).toBe(true);
    expect(form.listOfferings).not.toHaveBeenCalled();
    connection.resolve("READY");
    await vi.advanceTimersByTimeAsync(0);
    expect(elements(form.render()).some(n => n.type === "TierCard")).toBe(true);
    expect(form.ensureIapReady).toHaveBeenCalledOnce();
    expect(form.purchasePackage).not.toHaveBeenCalled();
    expect(form.restorePurchases).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("only retries a stalled reconnect once the native attempt actually fails", async () => {
    vi.useFakeTimers();
    const form = await screen({ status: "UNAVAILABLE", retryable: true });
    const connection = deferred<string>();
    form.ensureIapReady.mockReturnValueOnce(connection.promise);
    retryButton(form.render())!.props.onPress();
    form.render();
    await vi.advanceTimersByTimeAsync(12000);
    expect(storeButton(form.render())).toBeDefined();
    expect(retryButton(form.render())).toBeUndefined();
    connection.resolve("UNAVAILABLE");
    await vi.advanceTimersByTimeAsync(0);
    expect(retryButton(form.render())).toBeDefined();
    expect(form.announce).toHaveBeenLastCalledWith("plans.title. common.retry");
    expect(form.ensureIapReady).toHaveBeenCalledTimes(2);
  });

  it("discards a slow connection after unmount", async () => {
    vi.useFakeTimers();
    const connection = deferred<string>();
    const form = await screen({ pendingConnection: connection.promise });
    form.unmount();
    const before = form.writes.length;
    expect(vi.getTimerCount()).toBe(0);
    connection.resolve("READY");
    await vi.advanceTimersByTimeAsync(12000);
    expect(form.writes).toHaveLength(before);
    expect(form.listOfferings).not.toHaveBeenCalled();
  });

  it("retries the iOS connection from Plans without restoring or buying until the user asks", async () => {
    const form = await screen({ status: "UNAVAILABLE", retryable: true });
    const retry = elements((await form.settled()).tree).find(node => node.type === "Button" && text(node).includes("common.retry"));
    expect(retry).toBeDefined();
    const gate = deferred<string>();
    form.ensureIapReady.mockReturnValueOnce(gate.promise);
    retry!.props.onPress();
    const loading = form.render();
    expect(text(loading)).not.toContain("common.retry");
    expect(elements(loading).find(node => node.props.accessibilityLabel === "plans.restorePurchases")?.props.disabled).toBe(true);
    gate.resolve("READY");
    const { tree } = await form.settled();
    expect(form.ensureIapReady).toHaveBeenCalledTimes(2);
    expect(form.restorePurchases).not.toHaveBeenCalled();
    expect(form.purchasePackage).not.toHaveBeenCalled();
    expect(elements(tree).find(node => node.props.accessibilityLabel === "plans.restorePurchases")?.props.disabled).toBe(false);
    await form.controls().restore();
    expect(form.restorePurchases).toHaveBeenCalledExactlyOnceWith("A", "ios", expect.any(Function), expect.objectContaining({ userId: expect.any(String) }));
  });

  it("iOS with IAP unavailable shows the load-failure text and the App Store subscriptions button only", async () => {
    const form = await screen({ status: "UNAVAILABLE", offerings: [] });
    const { tree, openExternalUrl } = await form.settled();
    expect(text(tree)).not.toContain("common.retry");
    expect(text(tree)).toContain("plans.unavailableTitle");
    expect(text(tree)).toContain("plans.unavailableDesc");
    expect(text(tree)).not.toContain("plans.iosOnly");
    expect(text(tree)).toContain("plans.autoRenewDisclaimer");
    const button = storeButton(tree)!;
    expect(button).toBeDefined();
    button.props.onPress();
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith("https://apps.apple.com/account/subscriptions");
    expect(links(tree)).toBe(3);
  });

  it("iOS with IAP ready but no offering loaded shows load-failure text without a store link", async () => {
    const form = await screen({ offerings: [] });
    const { tree } = await form.settled();
    expect(text(tree)).toContain("plans.noOfferings");
    expect(storeButton(tree)).toBeUndefined();
    expect(elements(tree).some(node => node.type === "TierCard")).toBe(false);
  });

  const retryButton = (tree: unknown) => elements(tree).find(n => n.type === "Button" && text(n).includes("common.retry"));

  it("offers one retry for a stalled iOS read and ignores the replaced request even before render", async () => {
    vi.useFakeTimers();
    const first = deferred<unknown[]>();
    const form = await screen({ pendingOfferings: first.promise });
    await vi.advanceTimersByTimeAsync(11999);
    expect(retryButton(form.render())).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    const slow = form.render();
    expect(text(slow)).not.toContain("plans.noOfferings");
    expect(elements(slow).find(n => n.props.accessibilityLabel === "plans.restorePurchases")!.props.disabled).toBe(false);
    const retry = retryButton(slow);
    expect(retry).toBeDefined();
    form.listOfferings.mockResolvedValueOnce([pkg]);
    retry!.props.onPress();
    retry!.props.onPress();
    first.resolve([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(text(form.render())).not.toContain("plans.noOfferings");
    await vi.advanceTimersByTimeAsync(12000);
    expect(elements(form.render()).some(n => n.type === "TierCard")).toBe(true);
    expect(form.listOfferings).toHaveBeenCalledTimes(2);
    expect(form.purchasePackage).not.toHaveBeenCalled();
    expect(form.restorePurchases).not.toHaveBeenCalled();
  });

  it("accepts a slow response without a retry and retires the delayed retry button", async () => {
    vi.useFakeTimers();
    const first = deferred<unknown[]>();
    const form = await screen({ pendingOfferings: first.promise });
    await vi.advanceTimersByTimeAsync(12000);
    const retry = retryButton(form.render());
    expect(retry).toBeDefined();
    first.resolve([pkg]);
    await vi.advanceTimersByTimeAsync(0);
    retry!.props.onPress();
    expect(elements(form.render()).some(n => n.type === "TierCard")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(form.listOfferings).toHaveBeenCalledOnce();
  });

  it("does not retry a stalled catalogue during restore", async () => {
    vi.useFakeTimers();
    const form = await screen({ pendingOfferings: deferred<unknown[]>().promise });
    await vi.advanceTimersByTimeAsync(12000);
    const button = retryButton(form.render())!;
    const gate = deferred<typeof restored>();
    form.restorePurchases.mockReturnValueOnce(gate.promise);
    const restore = elements(form.render()).find(n => n.props.accessibilityLabel === "plans.restorePurchases")!;
    const pending = restore.props.onPress();
    button.props.onPress();
    expect(retryButton(form.render())!.props.disabled).toBe(true);
    gate.resolve(restored);
    await pending;
    expect(retryButton(form.render())!.props.disabled).toBe(false);
    expect(form.listOfferings).toHaveBeenCalledOnce();
  });

  it("does not offer an iOS retry for stalled Android reads", async () => {
    vi.useFakeTimers();
    const form = await screen({ os: "android", pendingOfferings: deferred<unknown[]>().promise });
    await vi.advanceTimersByTimeAsync(12000);
    expect(retryButton(form.render())).toBeUndefined();
  });

  it("clears the pending iOS retry timer on unmount", async () => {
    vi.useFakeTimers();
    const form = await screen({ pendingOfferings: deferred<unknown[]>().promise });
    expect(vi.getTimerCount()).toBe(1);
    form.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries an empty iOS catalogue once, keeping restore available without opening billing", async () => {
    const form = await screen({ offerings: [] });
    const retry = retryButton((await form.settled()).tree);
    expect(retry).toBeDefined();
    const pending = deferred<unknown[]>();
    form.listOfferings.mockReturnValueOnce(pending.promise);
    retry!.props.onPress();
    retry!.props.onPress();
    form.render();
    const loading = (await form.settled()).tree;
    expect(retryButton(loading)).toBeUndefined();
    expect(elements(loading).some(n => n.type === "Skeleton")).toBe(true);
    expect(elements(loading).find(n => n.props.accessibilityLabel === "plans.restorePurchases")!.props.disabled).toBe(false);
    pending.resolve([pkg]);
    const done = await form.settled();
    expect(elements(done.tree).some(n => n.type === "TierCard")).toBe(true);
    retry!.props.onPress();
    form.render();
    await form.settled();
    expect(form.listOfferings).toHaveBeenCalledTimes(2);
    expect(form.purchasePackage).not.toHaveBeenCalled();
    expect(form.restorePurchases).not.toHaveBeenCalled();
    expect(done.openExternalUrl).not.toHaveBeenCalled();
  });

  it("offers a fresh retry after another empty iOS response", async () => {
    const form = await screen({ offerings: [] });
    for (let i = 0; i < 2; i++) {
      const retry = retryButton((await form.settled()).tree);
      expect(retry).toBeDefined();
      retry!.props.onPress();
      form.render();
    }
    await form.settled();
    expect(form.listOfferings).toHaveBeenCalledTimes(3);
  });

  it.each(["login", "unmount", "blur"])("ignores detached connection retry after %s", async boundary => {
    const form = await screen({ status: "UNAVAILABLE", retryable: true });
    const retry = retryButton((await form.settled()).tree)!;
    if (boundary === "login") signIn("B");
    else if (boundary === "blur") { form.blur(); form.focus(); }
    else form.unmount();
    const writes = form.writes.length;
    retry.props.onPress();
    expect(form.writes).toHaveLength(writes);
  });

  it.each(["ios", "android"] as const)("%s keeps the loading skeleton while offerings are still loading (no false empty-state flash)", async os => {
    const pending = deferred<unknown[]>();
    const form = await screen({ os, pendingOfferings: pending.promise });
    const loading = await form.settled();
    expect(elements(loading.tree).some(node => node.type === "Skeleton")).toBe(true);
    expect(elements(loading.tree).some(node => node.props.accessibilityLabel === "common.loading" && node.props.accessibilityState?.busy)).toBe(true);
    expect(text(loading.tree)).not.toContain("plans.iosOnly");
    expect(text(loading.tree)).not.toContain("plans.noOfferings");
    // Restore stays usable as soon as the store connection is ready, even if the product list is slow or never arrives.
    const restoreButton = elements(loading.tree).find(node => node.props.accessibilityLabel === "plans.restorePurchases")!;
    expect(restoreButton.props.disabled).toBe(false);
    pending.resolve([pkg]);
    const done = await form.settled();
    expect(elements(done.tree).some(node => node.type === "TierCard")).toBe(true);
  });

  it.each(["UNAVAILABLE", "READY"] as const)("Android without an offering (%s) shows the neutral notice: no button, no store terms", async status => {
    const form = await screen({ os: "android", status, offerings: [], retryable: true });
    const { tree, openExternalUrl } = await form.settled();
    expect(text(tree)).toContain("plans.iosOnlyTitle");
    expect(text(tree)).toContain("plans.iosOnlyDesc");
    expect(text(tree)).not.toContain("common.retry");
    expect(text(tree)).not.toContain("plans.unavailableDesc");
    expect(text(tree)).not.toContain("plans.autoRenewDisclaimer");
    expect(storeButton(tree)).toBeUndefined();
    expect(links(tree)).toBe(2);
    expect(openExternalUrl).not.toHaveBeenCalled();
  });
});

describe("Team seats on the plans screen", () => {
  const seatsCard = (tree: unknown) => elements(tree).find(node => node.type === "SeatsCard");
  it("is not there while the build switch is off", async () => {
    signIn("A");
    expect(seatsCard((await screen()).controls().tree)).toBeUndefined();
  });
  it("a seat purchase locks the plan and restore buttons, and only then", async () => {
    signIn("A");
    const view = await screen({ seats: true });
    const locked = () => {
      const nodes = elements(view.controls().tree);
      return [nodes.find(node => node.type === "TierCard")!, nodes.find(node => node.props.accessibilityLabel === "plans.restorePurchases")!].map(node => !!node.props.disabled);
    };
    expect(locked()).toEqual([false, false]);
    seatsCard(view.controls().tree)!.props.onBusy(true);
    expect(locked()).toEqual([true, true]);
    seatsCard(view.controls().tree)!.props.onBusy(false);
    expect(locked()).toEqual([false, false]);
  });
});

describe("a workspace that pays already", () => {
  const cards = (tree: unknown) => elements(tree).filter(node => node.type === "TierCard");
  const button = (tree: unknown, label: string) => elements(tree).find(node => node.type === "Button" && text(node) === label);
  const paid = (more: Partial<Extract<PlanSale, { kind: "paid" }>> = {}): PlanSale =>
    ({ kind: "paid", tier: "INDIVIDUAL", place: "web", grace: false, endsAt: null, ...more });

  it.each([
    ["web", paid(), "plans.paidWeb", false],
    ["store", paid({ place: "store" }), "plans.paidStore", true],
    ["other store", paid({ place: "other-store" }), "plans.paidOtherStore", false],
    ["unknown", paid({ place: "unknown" }), "plans.paidUnknown", false],
  ] as const)("says where it is paid (%s) and offers no purchase and no price", async (_where, sale, line, link) => {
    const form = await screen({ sale });
    await settle();
    const tree = form.render();
    expect(cards(tree)).toHaveLength(0);
    expect(text(tree)).toContain("plans.hasPlan");
    expect(text(tree)).toContain(line);
    expect(text(tree)).toContain("plans.paidTwice");
    expect(text(tree)).not.toContain("TRY 10");
    expect(Boolean(button(tree, "plans.openBilling"))).toBe(link);
  });

  it("names a failed payment, and the end of a cancelled plan", async () => {
    let form = await screen({ sale: paid({ grace: true }) });
    await settle();
    expect(text(form.render())).toContain("plans.paidGrace");
    form = await screen({ sale: paid({ endsAt: "2099-09-01" }) });
    await settle();
    expect(text(form.render())).toContain("plans.paidEnds");
    expect(text(form.render())).not.toContain("plans.paidTwice");
  });

  it("shows no purchase before the answer is there", async () => {
    const answer = deferred<PlanSale>();
    const form = await screen({ sale: answer.promise });
    await settle();
    expect(cards(form.render())).toHaveLength(0);
    answer.resolve({ kind: "open" });
    await settle();
    expect(cards(form.render())).toHaveLength(1);
  });

  it("sells nothing without an answer, says so, and tries again", async () => {
    const form = await screen({ sale: { kind: "unread" } });
    await settle();
    const tree = form.render();
    expect(cards(tree)).toHaveLength(0);
    expect(text(tree)).toContain("plans.notChecked");
    expect(form.announce).toHaveBeenCalledWith("plans.title. common.retry");
    form.readPlanSale.mockResolvedValue({ kind: "open" });
    button(tree, "common.retry")!.props.onPress();
    await settle();
    expect(cards(form.render())).toHaveLength(1);
  });

  it("asks again when the person comes back from the store and after a purchase", async () => {
    const form = await screen();
    await settle();
    form.readPlanSale.mockResolvedValue(paid({ place: "store" }));
    form.foreground();
    await settle();
    expect(cards(form.render())).toHaveLength(0);
    form.readPlanSale.mockResolvedValue({ kind: "open" });
    form.foreground();
    await settle();
    form.readPlanSale.mockResolvedValue(paid({ place: "store" }));
    const sheet = deferred<any>();
    form.purchasePackage.mockReturnValueOnce(sheet.promise);
    const buying = form.controls().purchase();
    form.render();
    sheet.resolve({ receiptTier: "INDIVIDUAL", effectiveTier: "INDIVIDUAL" });
    await buying;
    form.render();
    await settle();
    expect(cards(form.render())).toHaveLength(0);
  });

  it.each([[paid(), "plans.paidWeb"], [{ kind: "other-account" }, "plans.otherAccount"], [{ kind: "support" }, "plans.paidSupport"]] as const)(
    "keeps the reason of a refused purchase on the screen: %o", async (sale, line) => {
      const form = await screen();
      const sheet = deferred<any>();
      form.purchasePackage.mockReturnValueOnce(sheet.promise);
      const buying = form.controls().purchase();
      form.render();
      sheet.reject(new PlanNotForSaleError(sale));
      await buying;
      form.render();
      await settle();
      const tree = form.render();
      expect(text(tree)).toContain(line);
      expect(text(tree)).toContain("plans.nothingBought");
      expect(text(tree)).not.toContain("plans.purchaseFailed");
      expect(cards(tree)).toHaveLength(0);
    });

  it("says that a payment is under way, not that nothing was bought, and names who began it", async () => {
    const form = await screen();
    const sheet = deferred<any>();
    form.purchasePackage.mockReturnValueOnce(sheet.promise);
    const buying = form.controls().purchase();
    expect(form.purchasePackage.mock.calls[0].at(-1)).toEqual({ tenantId: "tenant-A", userId: "A" });
    form.render();
    sheet.reject(new PlanNotForSaleError({ kind: "pending" }));
    await buying;
    form.render();
    await settle();
    const tree = form.render();
    expect(text(tree)).toContain("plans.purchasePending");
    expect(text(tree)).not.toMatch(/plans\.(nothingBought|purchaseFailed)/);
    expect(cards(tree)).toHaveLength(0);
  });

  it.each([null, "INDIVIDUAL"])("a payment the store still waits for keeps the waiting card after Restore; the plan in force is %s", async effectiveTier => {
    const form = await screen();
    const reading = deferred<any>();
    form.restorePurchases.mockReturnValueOnce(reading.promise);
    const restoring = form.controls().restore();
    form.render();
    reading.resolve({ ...restored, effectiveTier, purchasePending: true, retryRequired: true });
    await restoring;
    form.render();
    await settle();
    const tree = form.render();
    // The sentence stands once; what else Restore found stays beside it.
    expect(text(tree).split("plans.purchasePending")).toHaveLength(2);
    expect(text(tree)).toContain("plans.restoredRetryRequired");
    expect(form.announce).toHaveBeenCalledExactlyOnceWith(`${effectiveTier ? "plans.restoredOk\n" : ""}plans.purchasePending\nplans.restoredRetryRequired`);
    expect(cards(tree)).toHaveLength(effectiveTier ? 1 : 0);
    expect(Boolean(button(tree, "common.retry"))).toBe(!effectiveTier);
  });

  it("a purchase somebody else began stays on the card after Restore, without a buy button", async () => {
    const form = await screen();
    form.restorePurchases.mockResolvedValueOnce({ ...restored, effectiveTier: null, otherOwner: true });
    await form.controls().restore();
    form.render();
    await settle();
    const tree = form.render();
    expect(text(tree).split("plans.startedByOther")).toHaveLength(2);
    expect(cards(tree)).toHaveLength(0);
    expect(button(tree, "common.retry")).toBeTruthy();
  });

  it("back in the app, or after Retry, a purchase paid meanwhile is taken up before the plan is read", async () => {
    const form = await screen({ sale: { kind: "pending", asked: true } });
    await settle();
    expect(text(form.render())).toContain("plans.pendingDeclined");
    for (const again of [form.foreground, () => button(form.render(), "common.retry")!.props.onPress()]) {
      const look = deferred<boolean>();
      form.takeUpPurchase.mockReturnValueOnce(look.promise);
      const reads = form.readPlanSale.mock.calls.length;
      again();
      await settle();
      expect(form.readPlanSale).toHaveBeenCalledTimes(reads);
      look.resolve(true);
      await settle();
      expect(form.readPlanSale).toHaveBeenCalledTimes(reads + 1);
      expect(cards(form.render())).toHaveLength(0);
    }
    expect(form.readPlanSale).toHaveBeenLastCalledWith("A", "ios", { tenantId: "tenant-A", userId: "A" });
  });

  it.each([
    [{ kind: "other-owner" }, ["plans.startedByOther"], true], [{ kind: "other-owner", waiting: true }, ["plans.waitingOther"], true], [{ kind: "given-seat" }, ["plans.givenSeat"], true],
    [{ kind: "replaced" }, ["plans.purchaseReplaced"], true],
    [{ ...paid({ place: "store" }), tier: null, grace: true, endsAt: null, freeFrom: "2027-01-02" }, ["plans.paidGrace", "plans.paidTwice", "plans.paidCancelled:2027-01-02"], false],
  ] as [PlanSale, string[], boolean][])("says why nothing is sold: %o", async (sale, lines, retry) => {
    const form = await screen({ sale });
    await settle();
    const tree = form.render();
    for (const line of lines) expect(text(tree)).toContain(line);
    expect(cards(tree)).toHaveLength(0);
    expect(Boolean(button(tree, "common.retry"))).toBe(retry);
  });

  it("does not show the answer for one account to the next", async () => {
    const form = await screen({ sale: paid() });
    await settle();
    form.readPlanSale.mockImplementation(() => new Promise(() => {}));
    signIn("B");
    expect(text(form.render())).not.toContain("plans.hasPlan");
  });
});
