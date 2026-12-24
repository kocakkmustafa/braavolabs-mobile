import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { CLICK_TOOL, parseComputerClick, sameClick } from "./computerClick";
import { computerReviewCopy } from "./computerReviewCopy";
import { readPairedChange } from "./pairedReview";
import { ComputerClick } from "../components/ComputerClick";

const ui = vi.hoisted(() => ({ frames: true, seen: false }));
vi.mock("./decisionQueueConfig", async original => ({ ...await original<object>(), get APPROVAL_FRAMES() { return ui.frames; } }));
vi.mock("react", async original => ({ ...await original<object>(), useState: () => [ui.seen, (v: boolean) => { ui.seen = v; }], useCallback: (fn: unknown) => fn }));
vi.mock("react-native", () => ({ Text: "Text", View: "View", Platform: { OS: "ios" } }));
vi.mock("../components/ComputerPreview", () => ({ ComputerPreview: "ComputerPreview" }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { warning: "mark" } }) }));
vi.mock("./i18n", async original => ({ ...await original<object>(), getLocale: () => "en" }));

const actionId = randomUUID(), id = "p16_" + randomUUID(), handle = "b".repeat(64), runId = "pex_" + randomUUID();
const owner = { userId: "u1", tenantId: "t1", generation: 3, token: randomUUID() };
const recipient = { approvalId: id, runId, pipelineId: "p1", companyId: "c1" };
const digest = async (text: string) => createHash("sha256").update(text).digest("hex");
const sort = (v: any): any => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v);
const assignment = { computerId: randomUUID(), connectionId: randomUUID(), sessionId: randomUUID(), runId: "run_1", stepId: "s1", attemptMs: 5, revision: 2 };
const started = Date.now();
const input = (over: object = {}) => ({ op: "click", relaySessionId: "relay", localTaskId: randomUUID(), localActionId: actionId, computerSessionId: "cs", bundleId: "com.example.mail",
  windowId: 7, windowTitle: "New message", revision: 3, assignment, pngSha256: "c".repeat(64), pointsWidth: 400, pointsHeight: 200, x: 3, y: 4,
  capturedAtMs: started, expiresAtMs: started + 60_000, ...over });
const bound = { approvalId: id, approvalRunId: runId, pipelineId: "p1", companyId: "c1", actionId, actionHash: "v1:" + "a".repeat(64), expiresAtMs: started + 50_000 };
const less = (key: string) => Object.fromEntries(Object.entries(input()).filter(([k]) => k !== key));

describe("the signed click", () => {
  it("is read only in its exact shape", () => {
    expect(parseComputerClick(input(), bound)).toMatchObject({ app: "com.example.mail", windowId: 7, windowTitle: "New message", x: 3, y: 4, background: false,
      pngSha256: "c".repeat(64), actionHash: bound.actionHash, runId: "run_1",
      card: { id, runId, status: "PENDING", expiresAt: new Date(bound.expiresAtMs).toISOString(), run: { id: runId, pipeline: { id: "p1", company: { id: "c1" } } } } });
    expect(parseComputerClick(input({ background: true }), bound)?.background).toBe(true);
    expect(parseComputerClick(input({ windowTitle: "" }), bound)?.windowTitle).toBe("");
    const bad: unknown[] = [null, "x", [], ...Object.keys(input()).map(less), input({ more: 1 }), input({ op: "type" }), input({ background: false }), input({ background: undefined }),
      input({ windowTitle: null }), input({ windowTitle: "a".repeat(501) }), input({ x: 400 }), input({ y: -1 }), input({ x: 1.5 }), input({ pngSha256: "C".repeat(64) }),
      input({ localActionId: randomUUID() }), input({ expiresAtMs: started + 60_001 }), input({ capturedAtMs: started - 20_000, expiresAtMs: started + 40_000 }),
      input({ assignment: { ...assignment, runId } }), input({ assignment: { ...assignment, extra: 1 } }), input({ assignment: null })];
    for (const value of bad) expect(parseComputerClick(value, bound), JSON.stringify(value)).toBeNull();
    expect(parseComputerClick(input(), { ...bound, approvalRunId: "pr16_" + randomUUID() })).toBeNull();
  });
  it("is another one with any other part that is shown", () => {
    const click = parseComputerClick(input(), bound)!;
    expect(sameClick(click, { ...click })).toBe(true);
    for (const over of [{ x: 4 }, { windowTitle: "Other" }, { background: true }, { pngSha256: "d".repeat(64) }, { actionHash: "v1:x" }]) expect(sameClick(click, { ...click, ...over })).toBe(false);
  });
});

type Node = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
const nodes = (n: unknown): Node[] => (Array.isArray(n) ? n.flatMap(nodes) : n && typeof n === "object" ? [n as Node, ...nodes((n as Node).props.children)] : []);
const words = (n: unknown): string => (Array.isArray(n) ? n.map(words).join("") : typeof n === "string" ? n : n && typeof n === "object" ? words((n as Node).props.children) : "").replace(/[\u2066\u2069\u200e]/g, "");
describe("the screen of a click", () => {
  afterEach(() => { ui.seen = false; });
  const draw = (over: object = {}, onShown = vi.fn()) => ComputerClick({ click: parseComputerClick(input(over), bound)!, onShown });
  it("names the app, the window, the point and the way, and asks for the picture of that click", () => {
    const tree = draw();
    for (const part of ["com.example.mail", "New message", "3, 4", computerReviewCopy("front"), computerReviewCopy("pictureWaiting")]) expect(words(tree)).toContain(part);
    expect(words(draw({ background: true }))).toContain(computerReviewCopy("behind"));
    expect(words(draw({ windowTitle: "" }))).toContain(computerReviewCopy("noTitle"));
    const picture = nodes(tree).find(n => n.type === "ComputerPreview")!;
    expect(picture.props.expects).toMatchObject({ x: 3, y: 4, windowTitle: "New message" });
    expect(picture.props.card).toMatchObject({ id });
  });
  it("marks what a title hides", () => {
    const tree = draw({ windowTitle: "bank\u202e" });
    expect(words(tree)).toContain("bank[U+202E]");
    expect(words(tree)).toContain(computerReviewCopy("marks"));
  });
  it("passes on that the picture is there, and says so", () => {
    const onShown = vi.fn();
    (nodes(draw({}, onShown)).find(n => n.type === "ComputerPreview")!.props.onShown as (v: boolean) => void)(true);
    expect(onShown).toHaveBeenCalledExactlyOnceWith(true);
    expect(words(draw())).toContain(computerReviewCopy("pictureNote"));
  });
});

describe("the phone link of a click", () => {
  const send = vi.fn<typeof fetch>();
  let phone: PhoneSession;
  beforeEach(() => {
    ui.frames = true;
    send.mockReset();
    vi.stubGlobal("fetch", send);
    phone = { credential: () => ({ deviceId: "d", keyId: "k" }), userId: "u1", tenantId: "t1", generation: 3, active: () => true, enrolled: () => true,
      signal: new AbortController().signal, handle: () => handle, confirmDecision: async () => "A".repeat(86) } as unknown as PhoneSession;
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const answer = async (over: object = {}) => {
    const action = { toolName: CLICK_TOOL, amountUsd: null, input: input(over) };
    // The owner's session is another one than the relay session, as on the server.
    return { companyId: "c1", pipelineId: "p1", surface: "desktop", action, relaySessionId: "relay", fields: { userId: "u1", tenantId: "t1", sessionId: "owner-session", deviceId: "d", keyId: "k", approvalId: id, runId, actionId,
      actionHash: "v1:" + await digest(JSON.stringify(sort({ ...action, runId, tenantId: "t1", type: "SPEND", v: 1 }))), expiresAtMs: started + 50_000, nonce: "a".repeat(32) } };
  };
  const read = async (value: unknown) => {
    for (const reply of [recipient, value, recipient]) send.mockResolvedValueOnce(Response.json(reply));
    return readPairedChange(id, owner, api, phone, () => true, digest);
  };
  it("hands over the click of the signed bytes, and tells the server that it can show it", async () => {
    const value = await answer({ background: true });
    const change = await read(value);
    expect(change?.click).toMatchObject({ windowTitle: "New message", background: true, actionHash: value.fields.actionHash });
    expect(change).toMatchObject({ execution: null, computer: null, site: null });
    expect(change!.text).not.toContain("New message");
    expect(change!.delivery.executingRunId).toBe("run_1");
    expect(new Headers(send.mock.calls[1][1]!.headers).get("X-Braavo-Shows")).toBe("computer.input.v1, computer.command.v1, computer.click.v1");
  });
  it("refuses another title or picture than the signed one, and another relay session", async () => {
    for (const over of [{ windowTitle: "Other" }, { pngSha256: "d".repeat(64) }, { background: true }]) {
      const value = await answer();
      Object.assign(value.action.input, over);
      expect(await read(value)).toBeNull();
      send.mockReset();
    }
    expect(await read({ ...await answer(), relaySessionId: "other" })).toBeNull();
  });
  it("shows nothing to approve while this build cannot show the picture", async () => {
    ui.frames = false;
    expect(await read(await answer())).toBeNull();
    expect(new Headers(send.mock.calls[1][1]!.headers).get("X-Braavo-Shows")).toBe("computer.input.v1, computer.command.v1"); // so the server says "update"
  });
});
