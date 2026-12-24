import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandReview } from "../components/CommandReview";
import { api } from "./api";
import type { PhoneSession } from "./approvalRecipient";
import { commandPlace, parseCommandReview } from "./commandReview";
import { COMMAND_KEYS, commandReviewCopy } from "./commandReviewCopy";
import { SHOWS } from "./computerReview";
import { computerReviewCopy } from "./computerReviewCopy";
import { EXECUTION_TOOL } from "./executionResult";
import examples from "./fixtures/remote-command.v1.json";
import { SUPPORTED_LOCALES } from "./localeRegistry";
import { submitReview } from "./pairedDecision";
import { readPairedChange } from "./pairedReview";

const lang = vi.hoisted(() => ({ now: "en" }));
vi.mock("react-native", () => ({ Text: "Text", View: "View", Platform: { OS: "ios" } }));
vi.mock("./useTheme", () => ({ useTheme: () => ({ colors: { warning: "mark" } }) }));
vi.mock("./i18n", async original => ({ ...await original<typeof import("./i18n")>(), getLocale: () => lang.now }));

const ssh = (over: object = {}) => ({ kind: "computer.command.v1", remote: "ssh", target: "deploy@build.example", command: "ssh deploy@build.example rm -rf /srv/old", ...over });
const docker = (verb: string) => ssh({ remote: "docker", target: "web", command: `docker ${verb} web ls /app` });

describe("the review of a command", () => {
  it("is read only in its exact shape", () => {
    expect(parseCommandReview(ssh())).toEqual({ remote: "ssh", target: "deploy@build.example", command: "ssh deploy@build.example rm -rf /srv/old" });
    expect(parseCommandReview(ssh({ target: "-p 22 a@b", command: "ssh  -p 22 a@b id" }))).not.toBeNull();
    for (const bad of [null, [], "x", {}, ssh({ kind: "computer.command.v2" }), ssh({ kind: "computer.input.v1" }), ssh({ cut: true }), ssh({ remote: "podman" }),
      ssh({ target: "" }), ssh({ target: "root@build.example" }), ssh({ command: "" }), ssh({ command: 1 }), ssh({ command: "ssh deploy@build.example" }),
      ssh({ command: "ssh deploy@build.example2 id" }), ssh({ command: "ssh deploy@build.example id\n" }), ssh({ command: "ssh deploy@build.example ‮di" }),
      ssh({ command: "ssh deploy@build.example " + "a".repeat(4000) }), docker("rm")]) expect(parseCommandReview(bad), JSON.stringify(bad)).toBeNull();
    const { target: _t, ...without } = ssh();
    expect(parseCommandReview(without)).toBeNull();
  });
  // The examples the platform and the computer check: whatever they accept, the phone can show.
  it("shows every command the platform lets through", () => {
    expect(examples.accepted.length).toBeGreaterThan(5);
    for (const { remote, target, command } of examples.accepted) {
      expect(parseCommandReview({ kind: "computer.command.v1", remote, target, command }), command).toEqual({ remote, target, command });
    }
  });
  it("knows a server, a running container and a new one", () => {
    expect([ssh(), docker("exec"), docker("run")].map(r => commandPlace(parseCommandReview(r)!))).toEqual(["ssh", "exec", "run"]);
  });
});

type Node = { type: unknown; props: { children?: unknown; numberOfLines?: number; style?: { color?: string; writingDirection?: string } } };
const nodes = (n: unknown): Node[] => (Array.isArray(n) ? n.flatMap(nodes) : n && typeof n === "object" ? [n as Node, ...nodes((n as Node).props.children)] : []);
const words = (n: unknown): string => (Array.isArray(n) ? n.map(words).join("") : typeof n === "string" ? n : n && typeof n === "object" ? words((n as Node).props.children) : "");
describe("the screen", () => {
  afterEach(() => { lang.now = "en"; });
  const draw = (input: unknown) => CommandReview({ review: parseCommandReview(input)! });
  it("shows the whole command and where it runs, uncut", () => {
    const command = "ssh deploy@build.example echo " + "word ".repeat(700) + "end";
    const tree = draw(ssh({ command }));
    for (const part of [commandReviewCopy("sshTitle"), command, commandReviewCopy("server"), "deploy@build.example"]) expect(words(tree)).toContain(part);
    expect(nodes(tree).every(n => n.props.numberOfLines === undefined)).toBe(true);
    expect(words(draw(docker("exec")))).toContain(commandReviewCopy("container"));
    expect(words(draw(docker("run")))).toContain(commandReviewCopy("image"));
  });
  it("marks spaces that cannot be counted by eye", () => {
    const tree = draw(ssh({ command: "ssh deploy@build.example rm -rf  /srv" }));
    expect(nodes(tree).filter(n => n.props.style?.color === "mark").map(words).join("")).toBe("␣␣");
    expect(words(tree)).toContain(computerReviewCopy("marks"));
  });
  it.each([...SUPPORTED_LOCALES])("is complete and keeps the command left to right in %s", locale => {
    lang.now = locale;
    const tree = draw(ssh());
    expect(nodes(tree).filter(n => words(n) === "‎ssh deploy@build.example rm -rf /srv/old" && n.type === "Text").map(n => n.props.style?.writingDirection)).toEqual(["ltr"]);
    const all = COMMAND_KEYS.map(k => commandReviewCopy(k));
    expect(all.every(v => v.trim())).toBe(true);
    if (locale !== "en") { lang.now = "en"; for (const key of ["sshTitle", "execTitle", "runTitle", "notice"] as const) expect(all[COMMAND_KEYS.indexOf(key)]).not.toBe(commandReviewCopy(key)); }
  });
});

const id = "p16_" + randomUUID(), runId = "pex_" + randomUUID(), handle = randomBytes(32).toString("hex");
const owner = { userId: "u1", tenantId: "t1", generation: 3, token: randomUUID() };
const recipient = { approvalId: id, runId, pipelineId: "p1", companyId: "c1" };
const digest = async (text: string) => createHash("sha256").update(text).digest("hex");
const sort = (v: any): any => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v);
const assignmentId = randomUUID(), actionId = randomUUID();
const effect = { effectId: randomUUID(), effectHash: "c".repeat(64), assignmentId, computerId: randomUUID(), runId: "run_1", stepId: "s1", attemptMs: 5, sessionId: randomUUID() };
async function answer(shown: unknown) {
  const action = { toolName: EXECUTION_TOOL, amountUsd: null, input: { op: "execute", localTaskId: assignmentId, localActionId: actionId, relaySessionId: "s", effect, review: shown } };
  return { companyId: "c1", pipelineId: "p1", surface: "cli", action, fields: { userId: "u1", tenantId: "t1", sessionId: "s", deviceId: "d", keyId: "k", approvalId: id, runId, actionId,
    actionHash: "v1:" + await digest(JSON.stringify(sort({ ...action, runId, tenantId: "t1", type: "SPEND", v: 1 }))), expiresAtMs: Date.now() + 60_000, nonce: "a".repeat(32) } };
}
describe("the phone link", () => {
  const send = vi.fn<typeof fetch>();
  let phone: PhoneSession;
  beforeEach(() => {
    send.mockReset();
    vi.stubGlobal("fetch", send);
    phone = { credential: () => ({ deviceId: "d", keyId: "k" }), userId: "u1", tenantId: "t1", generation: 3, active: () => true, enrolled: () => true,
      signal: new AbortController().signal, handle: () => handle, confirmDecision: async () => "A".repeat(86) } as unknown as PhoneSession;
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const read = async (value: unknown) => {
    for (const reply of [recipient, value, recipient]) send.mockResolvedValueOnce(Response.json(reply));
    return readPairedChange(id, owner, api, phone, () => true, digest);
  };
  it("hands over the command of the signed bytes and names both reviews this version shows", async () => {
    const change = await read(await answer(ssh()));
    expect(change?.computer).toEqual(parseCommandReview(ssh()));
    expect(change?.execution).toEqual(effect);
    expect(change!.text).not.toContain("rm -rf");
    expect(SHOWS["X-Braavo-Shows"].split(",").map(x => x.trim())).toEqual(["computer.input.v1", "computer.command.v1"]);
    expect(new Headers(send.mock.calls[1][1]!.headers).get("X-Braavo-Shows")).toBe(SHOWS["X-Braavo-Shows"]);
  });
  it("shows nothing to approve for a command it cannot show or that was not signed", async () => {
    for (const shown of [ssh({ kind: "computer.command.v2" }), ssh({ cut: 5 }), ssh({ target: "other" })]) expect(await read(await answer(shown))).toBeNull();
    const value = await answer(ssh());
    (value.action.input as { review: unknown }).review = ssh({ command: "ssh deploy@build.example uptime" });
    expect(await read(value)).toBeNull();
  });
  it("sends the same word with the decision", async () => {
    const { fields } = await answer(ssh());
    send.mockResolvedValueOnce(Response.json({ success: false }));
    await submitReview(id, "APPROVED", owner, phone, () => true, async () => fields as never);
    expect(new Headers(send.mock.calls[0][1]!.headers).get("X-Braavo-Shows")).toBe(SHOWS["X-Braavo-Shows"]);
  });
});
