// MOB-12 with EK4-05, whole path with every Watch switch ON: the approval screen connects the Watch,
// offers the verified review, takes one tap, gets the grant, has the Watch sign and shows the
// server's committed record. Synthetic account, Watch and server; the P-256 signatures are real and
// both sides check them over the exact texts of the contract.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPublicKey, generateKeyPairSync, randomUUID, sign, verify, type KeyObject } from "node:crypto";
import { createTabDecisions } from "./tabDecisions";
import { bindApprovalTap } from "./approvalTarget";
import { executionCopy } from "./executionResultCopy";
import { watchCopy } from "./watchCopy";
import { enrollmentInput, enrollmentPrefix, isEnrollmentInput, possessionInput } from "./watchEnrollment";
import { watchInput, watchPrefix, type WatchGrant } from "./watchDecision";
import { forgetAllDecisions } from "./approvalDecisionFlow";
import ApprovalRoute from "../app/approval/[id]";

const flags = vi.hoisted(() => ({ on: true }));
const ui = vi.hoisted(() => ({
  id: "", app: "active", tap: null as string | null, os: "ios",
  owner: { userId: "u_1", tenantId: "t_1", generation: 1, token: crypto.randomUUID() as string },
  decisions: null as unknown as ReturnType<typeof createTabDecisions>,
  phone: null as import("./approvalRecipient").PhoneSession | null,
  fetch: vi.fn(), review: vi.fn(), bridge: {} as Record<string, unknown>,
  state: [] as unknown[], index: 0, visible: { current: null }, focus: () => () => {}, change: (_: string) => {},
}));
vi.mock("react", () => ({
  useCallback: (fn: unknown) => fn, useRef: () => ui.visible,
  useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
  useState(initial: unknown) {
    const i = ui.index++;
    if (!(i in ui.state)) ui.state[i] = typeof initial === "function" ? initial() : initial;
    return [ui.state[i], (value: unknown) => { ui.state[i] = value; }];
  },
}));
vi.mock("react-native", () => ({
  ScrollView: "ScrollView", Text: "Text", View: "View", Platform: { get OS() { return ui.os; } },
  NativeModules: { get BraavoWatchStatus() { return ui.bridge; } },
  AppState: { get currentState() { return ui.app; }, addEventListener: (_: string, fn: typeof ui.change) => {
    ui.change = fn; return { remove() {} };
  } },
}));
vi.mock("expo-router", () => ({
  Redirect: "Redirect", useNavigation: () => ({ isFocused: () => true }), useRouter: () => ({ push() {} }),
  useFocusEffect: (fn: typeof ui.focus) => { ui.focus = fn; }, useLocalSearchParams: () => ({ id: ui.id, tap: ui.tap }),
}));
vi.mock("./store", () => ({
  getTabDecisions: () => ui.decisions, getAuthSessionSnapshot: () => ({ ...ui.owner }),
  isAuthSessionCurrent: (o: typeof ui.owner) => o.generation === ui.owner.generation,
  useAppStore: (select: Function) => select({ ...ui.owner, sessionGeneration: ui.owner.generation, user: { id: ui.owner.userId } }),
}));
vi.mock("./approvalTarget", async original => ({ ...await original<typeof import("./approvalTarget")>(), APPROVAL_PUSH_DETAIL: true }));
vi.mock("./watchOneTapFlag", () => ({ get WATCH_ONE_TAP() { return flags.on; } }));
vi.mock("./watchDecision", async original => ({ ...await original<typeof import("./watchDecision")>(), get WATCH_DECISIONS() { return flags.on; } }));
vi.mock("../components/ApprovalPhone", () => ({ useApprovalPhone: () => ui.phone }));
vi.mock("./pairedReview", () => ({ readPairedChange: ui.review }));
vi.mock("./signedStop", () => ({ holdStop: vi.fn() }));
vi.mock("./api", () => {
  class ApiError extends Error { constructor(readonly status: number) { super("Synthetic"); } }
  return { api: {}, ApiError, OfflineBlockedError: class extends Error {}, apiFetch: ui.fetch,
    isSnapshotSessionCurrent: (o: typeof ui.owner) => o.generation === ui.owner.generation && o.userId === ui.owner.userId };
});
vi.mock("./useDisclosureLink", () => ({ useDisclosureLink: () => ({ isCurrentVisit: () => true }) }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: {} }) }));
vi.mock("./i18n", () => ({ getLocale: () => "en", useT: () => (k: string) => k, t: (k: string) => k }));
vi.mock("../components/ExternalAutomationPanel", () => ({ HeldControls: "HeldControls" }));
vi.mock("../app/(tabs)/approvals", () => ({ ApprovalCard: "ApprovalCard" }));
vi.mock("../components/ComputerClick", () => ({ ComputerClick: "ComputerClick" }));
vi.mock("../components/ComputerReview", () => ({ ComputerReview: "ComputerReview" }));
vi.mock("../components/Button", () => ({ Button: "Button" }));
vi.mock("../components/SaidLine", () => ({ SaidLine: "Text" }));
vi.mock("../components/BackHeader", () => ({ BackHeader: "BackHeader" }));

const pair = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
const raw = (key: KeyObject) => {
  const { x, y } = key.export({ format: "jwk" });
  return Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]).toString("hex");
};
const es256 = (input: string, key: KeyObject) => sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
const checks = (input: string, hex: string, signature: string) => verify("sha256", Buffer.from(input), {
  key: createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: Buffer.from(hex.slice(2, 66), "hex").toString("base64url"),
    y: Buffer.from(hex.slice(66), "hex").toString("base64url") } }), dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"));
const hex32 = () => randomUUID().replaceAll("-", "");

/** Behaves as native/watch-status/WatchLink.swift does (scripts/check-watch-link.swift runs the real one). */
type Watch = {
  reachable: boolean; sees: null | Record<string, unknown>; choice: string | null; status: unknown; told: string[];
  tamper(signature: string): string; late: (() => void) | null; slow: boolean; lose(): void;
  tap(decision: string, approvalId?: unknown, round?: unknown): boolean; listening(): boolean;
  bridge: { link(result: (ok: unknown) => void): void; nextTap(result: (m: unknown) => void): void; endTap(): void;
    tell(message: string, result: (reply: unknown) => void): void };
};
function createWatch() {
  let key: { device: string; key: string; pair: ReturnType<typeof pair>; owner: string[] } | null = null;
  let tapResult: ((m: unknown) => void) | null = null;
  const watch: Watch = {
    reachable: true, sees: null as null | Record<string, unknown>, choice: null as string | null, status: null as unknown, told: [] as string[],
    tamper: (signature: string) => signature, late: null as (() => void) | null, slow: false,
    lose() { key = null; },
    tap(decision: string, approvalId = watch.sees?.approvalId, round = watch.sees?.round) {
      const listener = tapResult;
      tapResult = null;
      watch.choice = decision;
      listener?.(JSON.stringify({ kind: "tap", round, approvalId, decision }));
      return !!listener;
    },
    listening: () => !!tapResult,
    bridge: {
      link: (result: (ok: unknown) => void) => result(watch.reachable),
      nextTap(result: (m: unknown) => void) { tapResult?.(null); tapResult = result; },
      endTap() { const r = tapResult; tapResult = null; r?.(null); },
      tell(message: string, result: (reply: unknown) => void) {
        if (!watch.reachable) return result(null);
        watch.told.push(message);
        const m = JSON.parse(message);
        if (m.kind === "enroll") {
          key = { device: "watch:" + hex32(), key: "wkey:" + hex32(), pair: pair(), owner: [m.tenant, m.user] };
          const publicKey = raw(key.pair.publicKey);
          return result(JSON.stringify({ device: key.device, key: key.key, publicKey, signature: es256(JSON.stringify(["braavo.watch-possession", 1, "ES256",
            m.tenant, m.user, m.phoneDevice, m.phoneKey, key.device, key.key, publicKey, m.expiresAtMs]), key.pair.privateKey) }));
        }
        if (m.kind === "offer") { if (key) watch.sees = m; return result(JSON.stringify({ ok: !!key })); }
        if (m.kind === "clear") { if (m.round === watch.sees?.round) watch.sees = null; return result('{"ok":true}'); }
        if (m.round !== watch.sees?.round) return result('{"ok":false}');
        if (m.kind === "result") { watch.status = m.status; watch.sees = null; return result('{"ok":true}'); }
        const prefix = key && watchPrefix(key.owner[0], key.owner[1], key.device, key.key);
        const fine = key && prefix && m.input.startsWith(prefix) && m.input.includes(`"${watch.sees?.approvalId}"`) && m.input.endsWith(`"${watch.choice}"]`);
        const answer = () => result(JSON.stringify(fine ? { signature: watch.tamper(es256(m.input, key!.pair.privateKey)) } : { ok: false }));
        if (watch.slow) watch.late = answer; else answer();
      },
    },
  };
  return watch;
}

const phonePair = pair();
const phoneId = hex32();
const phoneDevice = "phone:" + phoneId, phoneKey = "key:" + phoneId;
const handle = hex32() + hex32();
const actionHash = "v1:" + "c".repeat(64);

/** The platform's routes, as watch-decision.ts answers them. */
function createServer() {
  type Key = { publicKey: string; watchDeviceId: string; watchKeyId: string };
  const server = {
    approvals: false, enrolled: null as Key | null, committed: null as Record<string, unknown> | null, lost: false, calls: [] as string[],
    grant: {} as Record<string, unknown>, open: null as WatchGrant | null,
    async fetch(path: string, options: { body: string; headers: Record<string, string> }) {
      const { ApiError } = await import("./api") as unknown as { ApiError: new (status: number) => Error };
      const body = JSON.parse(options.body);
      const route = path.replace("/watch-decisions/v1/", "");
      server.calls.push(route);
      expect(options).toMatchObject({ token: ui.owner.token, redirect: "error", skipAuthRefresh: true, cache: "no-store" });
      if (options.headers["X-Braavo-Pairing-Handle"] !== handle) throw new ApiError(404);
      if (route === "keys") {
        const e = { ...body, tenantId: "t_1", userId: "u_1", phoneDeviceId: phoneDevice, phoneKeyId: phoneKey };
        if (body.phonePublicKey !== raw(phonePair.publicKey) || !checks(enrollmentInput(e), body.phonePublicKey, body.phoneSignature) ||
            !checks(possessionInput(e), body.publicKey, body.watchSignature)) throw new ApiError(404);
        server.enrolled = body;
        return { watchDeviceId: body.watchDeviceId, watchKeyId: body.watchKeyId, validUntilMs: Date.now() + body.validForSec * 1000, approvals: server.approvals };
      }
      if (route === "grants") {
        if (body.watchKeyId !== server.enrolled?.watchKeyId) throw new ApiError(404);
        server.open = { grantId: "wg1_" + randomUUID(), tenantId: "t_1", userId: "u_1", watchDeviceId: server.enrolled!.watchDeviceId,
          watchKeyId: body.watchKeyId, approvalId: body.approvalId, actionHash, nonce: hex32(), expiresAtMs: Date.now() + 60_000, ...server.grant } as WatchGrant;
        return server.open;
      }
      if (route === "receipt") { if (!server.committed) throw new ApiError(404); return server.committed; }
      expect(route).toBe("decisions");
      const { payload, signature } = body.envelope;
      const grant = server.open;
      if (!grant || payload.grantId !== grant.grantId || (payload.decision === "APPROVED" && !server.approvals) ||
          !checks(watchInput(grant, payload.decision)!, server.enrolled!.publicKey, signature)) throw new ApiError(404);
      server.open = null;
      server.committed = { receiptId: "wr1_" + randomUUID(), committed: true, grantId: grant.grantId, approvalId: grant.approvalId, actionHash,
        watchKeyId: grant.watchKeyId, decision: payload.decision, decidedAtMs: Date.now() };
      if (server.lost) throw new Error("The answer was lost");
      return server.committed;
    },
  };
  return server;
}

let watch: ReturnType<typeof createWatch>;
let server: ReturnType<typeof createServer>;
let lifetime: AbortController;
let extra: Record<string, unknown>;
let leave: () => void;
const prompt = vi.fn();
const decide = vi.fn();

const flat = (node: any): any[] => Array.isArray(node) ? node.flatMap(flat)
  : node && typeof node === "object" ? [node, ...flat(node.props?.children)] : [];
function screen() {
  ui.index = 0;
  const target = ApprovalRoute();
  const nodes = flat(target.type(target.props));
  const texts = nodes.filter(n => n.type === "Text").map(n => n.props.children);
  return { texts, press: (label: string) => nodes.find(n => n.type === "Button" && n.props.children === label)?.props.onPress as (() => void) | undefined };
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
async function open() {
  screen();
  leave = ui.focus();
  await settle();
}
async function connect() {
  await open();
  screen().press(watchCopy("connect"))!();
  await settle();
}

beforeEach(() => {
  flags.on = true;
  watch = createWatch();
  server = createServer();
  lifetime = new AbortController();
  extra = {};
  leave = () => {};
  Object.assign(ui, { id: "p16_" + randomUUID(), app: "active", os: "ios", state: [], index: 0, bridge: watch.bridge, decisions: createTabDecisions(),
    owner: { userId: "u_1", tenantId: "t_1", generation: 1, token: randomUUID() } });
  prompt.mockReset().mockImplementation(async (input: string) => es256(input, phonePair.privateKey));
  decide.mockReset().mockResolvedValue(false);
  ui.fetch.mockReset().mockImplementation(server.fetch);
  const expiresAtMs = Date.now() + 200_000;
  ui.review.mockReset().mockImplementation(async () => ({ text: "Synthetic review", expiresAtMs, binding: "b", execution: null, site: null,
    computer: null, click: null, delivery: { actionHash }, decide, ...extra }));
  ui.phone = { userId: "u_1", tenantId: "t_1", generation: 1, active: () => !lifetime.signal.aborted, enrolled: () => true, signal: lifetime.signal, handle: () => handle,
    credential: () => ({ deviceId: phoneDevice, keyId: phoneKey }), publicKey: () => raw(phonePair.publicKey),
    confirmDecision: vi.fn(), confirmWatch: prompt } as unknown as typeof ui.phone;
  ui.tap = bindApprovalTap(ui.id, ui.owner);
});
afterEach(() => { leave(); lifetime.abort(); forgetAllDecisions(); });

describe("a decision on the Watch", () => {
  it("goes from the screen to the server's committed record", async () => {
    await connect();
    expect(prompt).toHaveBeenCalledOnce();
    expect(isEnrollmentInput(prompt.mock.calls[0][0], enrollmentPrefix("t_1", "u_1", phoneDevice, phoneKey), Date.now())).toBe(true);
    expect(watch.sees).toEqual({ kind: "offer", round: expect.any(Number), approvalId: ui.id, text: "Synthetic review", whole: true, canApprove: false });
    expect(screen().texts).toContain(watchCopy("offered"));
    expect(watch.tap("REJECTED")).toBe(true);
    await settle();
    expect(server.committed).toMatchObject({ decision: "REJECTED", approvalId: ui.id });
    expect(watch.status).toBe("REJECTED");
    expect(screen().texts).toContain("status.rejected");
    expect(server.calls).toEqual(["keys", "grants", "decisions"]);
    expect(decide).not.toHaveBeenCalled();
    // Nothing of the phone's own authority went to the Watch.
    expect(watch.told.join()).not.toContain(handle);
    expect(watch.told.join()).not.toContain(await prompt.mock.results[0].value);
  });

  it("approves when the server allows a Watch to approve", async () => {
    server.approvals = true;
    await connect();
    expect(watch.sees).toMatchObject({ canApprove: true });
    watch.tap("APPROVED");
    await settle();
    expect(server.committed).toMatchObject({ decision: "APPROVED" });
    expect(screen().texts).toContain("status.approved");
  });

  it.each([["computer", { computer: {} }], ["click", { click: {} }], ["long text", { text: "x".repeat(2_001) }]])(
    "keeps the yes on the phone for %s", async (_, change) => {
      server.approvals = true;
      extra = change;
      await connect();
      expect(watch.sees).toMatchObject({ canApprove: false });
      expect((watch.sees!.text as string).length).toBeLessThanOrEqual(2_000);
      watch.tap("APPROVED"); // a Watch that sends it all the same
      await settle();
      expect(server.calls).toEqual(["keys"]);
      expect(watch.listening()).toBe(true);
    });

  it.each([["another approval", "p16_" + randomUUID(), undefined], ["an older showing", undefined, 1]])("ignores a tap for %s", async (_, id, round) => {
    await connect();
    watch.tap("REJECTED", id, round);
    await settle();
    expect(server.calls).toEqual(["keys"]);
    expect(watch.listening()).toBe(true);
  });

  it("opens the review again when the phone was put away while the Watch was asked", async () => {
    watch.slow = true;
    await connect();
    watch.tap("REJECTED");
    await settle();
    expect(watch.late).toBeTruthy();
    ui.app = "background";
    ui.change("background");
    await settle();
    expect(watch.status).toBe("NOT_SENT");
    watch.late!(); // the passcode came too late
    await settle();
    expect(server.calls).toEqual(["keys", "grants"]);
    ui.app = "active";
    ui.change("active");
    await settle();
    expect(screen().press("approvals.reject")).toBeDefined();
    // The key is still good: the review is offered again and can be decided.
    watch.slow = false;
    watch.tap("REJECTED");
    await settle();
    expect(server.committed).toMatchObject({ decision: "REJECTED" });
    expect(prompt).toHaveBeenCalledOnce();
  });

  it("does not hold the review up for a grant that hangs when the phone is put away", async () => {
    ui.fetch.mockImplementation((path: string, options: { signal: AbortSignal } & Parameters<typeof server.fetch>[1]) => path.endsWith("/grants")
      ? new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(new Error("Aborted")))) : server.fetch(path, options));
    await connect();
    watch.tap("REJECTED");
    await settle();
    ui.app = "background";
    ui.change("background");
    ui.app = "active";
    ui.change("active");
    await settle();
    expect(watch.status).toBe("NOT_SENT");
    screen().press("approvals.reject")!();
    await settle();
    expect(decide).toHaveBeenCalledOnce();
  });

  it("keeps a sent decision when the phone is put away, and never offers it again", async () => {
    let answer = () => {};
    ui.fetch.mockImplementation(async (path: string, options: never) => {
      const reply = await server.fetch(path, options);
      if (path.endsWith("/decisions")) await new Promise<void>(r => { answer = r; });
      return reply;
    });
    await connect();
    watch.tap("REJECTED");
    await settle();
    ui.app = "background";
    ui.change("background");
    ui.app = "active";
    ui.change("active");
    await settle();
    expect(screen().texts).toContain(executionCopy("sending"));
    answer();
    await settle();
    expect(screen().texts).toContain("status.rejected");
    expect(server.calls).toEqual(["keys", "grants", "decisions"]);
  });

  it.each([["RUN_BUDGET_NO_ROOM", "noRoom"], ["RUN_BUDGET_UNREADABLE", "unreadable"]])("OTO-02: %s is not \"already decided\": not sent, still open, with the reason", async (code, word) => {
    ui.fetch.mockImplementation(async (path: string, options: never) => {
      if (!path.endsWith("/decisions")) return server.fetch(path, options);
      const { ApiError } = await import("./api") as unknown as { ApiError: new (status: number) => Error };
      throw Object.assign(new ApiError(409), { code });
    });
    server.approvals = true;
    await connect();
    watch.tap("APPROVED");
    await settle();
    expect(watch.status).toBe("NOT_SENT");
    expect(screen().texts).toContain("approvals.waiting." + word);
    expect(screen().texts).not.toContain(executionCopy("unknown"));
  });

  it("names the setting that holds back a yes: not sent, still open", async () => {
    ui.fetch.mockImplementation(async (path: string, options: never) => {
      if (!path.endsWith("/decisions")) return server.fetch(path, options);
      const { OfflineBlockedError } = await import("./api") as unknown as { OfflineBlockedError: new () => Error };
      throw new OfflineBlockedError();
    });
    server.approvals = true;
    await connect();
    watch.tap("APPROVED");
    await settle();
    expect(watch.status).toBe("NOT_SENT");
    expect(screen().texts).toContain("chat.errOfflineBlocked");
    expect(server.committed).toBeNull();
  });

  it.each(["grants", "decisions"])("says on the Watch that the request was already decided: %s", async route => {
    ui.fetch.mockImplementation(async (path: string, options: never) => {
      if (!path.endsWith("/" + route)) return server.fetch(path, options);
      ui.review.mockResolvedValue(null);
      const { ApiError } = await import("./api") as unknown as { ApiError: new (status: number) => Error };
      throw new ApiError(409);
    });
    await connect();
    watch.tap("REJECTED");
    await settle();
    expect(watch.status).toBe("ALREADY");
    expect(server.committed).toBeNull();
    // Read again on the phone, where the closed request is gone. Nothing is sent a second time.
    expect(screen().press("approvals.reject")).toBeUndefined();
    expect(ui.fetch.mock.calls.filter(([path]) => path.endsWith("/decisions")).length).toBeLessThanOrEqual(1);
  });

  it("looks a lost answer up and never sends the decision twice", async () => {
    server.lost = true;
    await connect();
    watch.tap("REJECTED");
    await settle();
    expect(watch.status).toBe("UNKNOWN");
    expect(server.calls).toEqual(["keys", "grants", "decisions", "receipt"]);
    expect(screen().texts).toContain("status.rejected");
  });

  it("says that it is not known while no record can be read", async () => {
    let down = true;
    ui.fetch.mockImplementation(async (path: string, options: never) => {
      if (path.endsWith("/decisions") || path.endsWith("/receipt")) {
        if (down) ui.review.mockResolvedValue(null);
        throw new Error("No connection");
      }
      return server.fetch(path, options);
    });
    await connect();
    const review = await ui.review.mock.results.at(-1)!.value;
    watch.tap("REJECTED");
    await settle();
    expect(screen().texts).toContain(executionCopy("unknown"));
    expect(screen().press("approvals.approve")).toBeUndefined();
    // Read again, and the server still shows it: nobody has decided, so the person may answer again.
    down = false;
    ui.review.mockReset().mockResolvedValue(review);
    screen().press(executionCopy("check"))!();
    await settle();
    expect(screen().texts).toContain("approvals.waiting.notRecorded");
    expect(screen().press("approvals.reject")).toBeDefined();
    expect(ui.fetch.mock.calls.filter(([path]) => path.endsWith("/decisions"))).toHaveLength(1);
  });

  it.each([["another action", { actionHash: "v1:" + "d".repeat(64) }], ["another account", { userId: "u_2" }],
    ["another approval", { approvalId: "p16_" + randomUUID() }], ["another Watch", { watchKeyId: "wkey:" + "f".repeat(32) }]])(
    "has nothing signed for a grant of %s, and the request stays open", async (_, change) => {
      server.grant = change;
      await connect();
      watch.tap("REJECTED");
      await settle();
      expect(server.calls).toEqual(["keys", "grants"]);
      expect(watch.told.some(m => m.includes('"sign"'))).toBe(false);
      expect(watch.status).toBe("NOT_SENT");
      expect(screen().texts).toContain(watchCopy("notSent"));
      expect(screen().press("approvals.reject")).toBeDefined();
    });

  it("asks for a new connection after the Watch lost its key", async () => {
    await connect();
    watch.lose();
    watch.tap("REJECTED");
    await settle();
    expect(server.calls).toEqual(["keys", "grants"]);
    screen().press(watchCopy("connect"))!();
    await settle();
    expect(server.calls).toEqual(["keys", "grants", "keys"]);
    watch.tap("REJECTED");
    await settle();
    expect(server.committed).toMatchObject({ decision: "REJECTED" });
  });

  it("does not take a signature that is not one", async () => {
    watch.tamper = () => "x";
    await connect();
    watch.tap("REJECTED");
    await settle();
    expect(server.calls).toEqual(["keys", "grants"]);
    expect(server.committed).toBeNull();
  });
});

describe("the connection", () => {
  it("ends the phone session with a refused prompt, as every prompt of this key does", async () => {
    // lib/approvalPhone.ts closes the session; lib/approvalPhone.test.ts holds the same for the other prompts.
    prompt.mockImplementation(async () => { lifetime.abort(); throw new Error("Synthetic"); });
    await connect();
    expect(server.calls).toEqual([]);
    expect(watch.sees).toBeNull();
    ui.index = 0;
    expect(ApprovalRoute().type).toBe("Redirect");
  });

  it("does not ask the phone's key once the screen that wanted it is gone", async () => {
    const { tell } = watch.bridge;
    let late = () => {};
    watch.bridge.tell = (message, result) => { late = () => tell(message, result); };
    await connect();
    leave();
    late();
    await settle();
    expect(prompt).not.toHaveBeenCalled();
    expect(server.calls).toEqual([]);
  });

  it.each(["no Watch", "phone not in front", "server"])("leaves the review open on the phone after a failure: %s", async cause => {
    if (cause === "no Watch") watch.reachable = false;
    if (cause === "phone not in front") prompt.mockRejectedValue(new Error("Synthetic"));
    if (cause === "server") ui.fetch.mockRejectedValue(new Error("Synthetic"));
    await connect();
    expect(watch.sees).toBeNull();
    expect(screen().texts).toContain(watchCopy("lost"));
    expect(screen().press("approvals.approve")).toBeDefined();
    if (cause === "no Watch") expect(prompt).not.toHaveBeenCalled();
  });

  it("offers the next review by itself, and takes the offer back when the screen goes", async () => {
    await connect();
    leave();
    expect(watch.sees).toBeNull();
    expect(watch.tap("REJECTED")).toBe(false);
    await open();
    expect(watch.sees).toMatchObject({ approvalId: ui.id });
    expect(prompt).toHaveBeenCalledOnce();
    ui.app = "background";
    ui.change("background");
    expect(watch.sees).toBeNull();
    expect(server.calls).toEqual(["keys"]);
  });

  it("ends with the phone session", async () => {
    await connect();
    lifetime.abort();
    expect(watch.tap("REJECTED")).toBe(false);
    expect(server.calls).toEqual(["keys"]);
  });

  it("takes the offer back when the person decides on the phone", async () => {
    await connect();
    screen().press("approvals.reject")!();
    expect(watch.sees).toBeNull();
    expect(watch.tap("REJECTED")).toBe(false);
    await settle();
    expect(decide).toHaveBeenCalledOnce();
  });

  it.each(["switches off", "Android", "site permission", "pause or resume", "older app"])("is not offered: %s", async cause => {
    if (cause === "switches off") flags.on = false;
    if (cause === "Android") ui.os = "android";
    if (cause === "site permission") extra = { site: { site: "example.test", duration: "once" } };
    if (cause === "pause or resume") extra = { control: { action: "PAUSE", targetId: "wf_1" } };
    if (cause === "older app") ui.bridge = {};
    await open();
    expect(screen().press(watchCopy("connect"))).toBeUndefined();
    expect(screen().press("approvals.reject")).toBeDefined();
    expect(watch.told).toEqual([]);
  });
});
