import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "ios", select: (o: any) => o.ios }, NativeModules: {} }));
vi.mock("./secureStorage", () => ({ secureStorage: { getItem: async () => null, setItem: async () => {} } }));

import { canonicalJson } from "./callerStatement";
import vector from "./ordered-review-v4.fixture.json";
import { parseReviewCard } from "./orderedReviewParse";
import { provesHash, showsWhatItNames } from "./orderedSignedText";

// The fixture is the platform's ordered-review-v4.json: one card with open, cut and hidden values, an address and a connector.
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const hashOf = (text: string) => "v1:" + sha("ordered-review.v4\n" + text);
const copy = () => structuredClone(vector.card) as any;
const TEXT = vector.card.signedText.text, HASH = "v1:" + vector.actionHash;
const proves = (raw: any, hash: unknown = hashOf(raw.signedText.text)) => provesHash(raw, parseReviewCard(raw), hash);
/** The card with another text, which has a right hash of its own. */
const withText = (change: (said: any) => void) => {
  const raw = copy(), said = JSON.parse(TEXT);
  change(said);
  raw.signedText.text = canonicalJson(said);
  return raw;
};
const withCard = (change: (card: any) => void) => { const raw = copy(); change(raw); return raw; };
const Z = "0".repeat(64);

it("computes the platform's own hash from its text", () => {
  expect(hashOf(TEXT)).toBe(HASH);
  expect(proves(copy(), HASH)).toBe(true);
  expect(showsWhatItNames(parseReviewCard(copy()))).toBe(true);
});

it("knows no other hash, version or form", () => {
  for (const hash of ["v1:" + Z, vector.actionHash, HASH.toUpperCase(), "v2:" + vector.actionHash, "v1:" + sha(TEXT), undefined, null])
    expect(provesHash(copy(), parseReviewCard(copy()), hash)).toBe(false);
  for (const signedText of [{ version: 3, text: TEXT }, { version: 5, text: TEXT }, { version: "4", text: TEXT }, { text: TEXT }, { version: 4 }, { version: 4, text: null }, TEXT, 4, false, []])
    expect(provesHash({ ...copy(), signedText }, parseReviewCard(copy()), HASH)).toBe(false);
});

it("lets a card without a text through: an older server, or a review from before it", () => {
  for (const signedText of [undefined, null]) expect(provesHash({ ...copy(), signedText }, parseReviewCard(copy()), "v1:" + Z)).toBe(true);
});

it.each<[string, (text: string) => string]>([
  ["a space", text => text.replace('"attempt":1', '"attempt": 1')],
  ["a line at the end", text => text + "\n"],
  ["a key twice", text => text.replace('"attempt":1', '"attempt":2,"attempt":1')],
  ["its keys in another order", text => { const { agent, ...rest } = JSON.parse(text); return JSON.stringify({ ...rest, agent }); }],
  ["a letter written as a code", text => text.replace('"Acme"', '"\\u0041cme"')],
  ["no object", () => "null"], ["a list", () => "[]"], ["no JSON", () => "{"], ["nothing", () => ""],
])("refuses a text with %s", (_what, change) => {
  const raw = copy();
  raw.signedText.text = change(TEXT);
  expect(raw.signedText.text).not.toBe(TEXT);
  expect(proves(raw)).toBe(false);
});

describe("a text that says something else than the card", () => {
  it.each<[string, (said: any) => void]>([
    ["the run", s => { s.runId = "run-2"; }], ["the step", s => { s.stepIndex = 0; }], ["the attempt", s => { s.attempt = 2; }],
    ["the name of the step", s => { s.step.name = "pay"; }], ["the role", s => { s.step.agentRole = "x"; }], ["the settings", s => { s.step.config.tone = "x"; }], ["no step", s => { s.step = null; }],
    ["the instructions", s => { s.agent.systemPrompt += "!"; }], ["the tools", s => { s.agent.tools.push("pay"); }], ["the id of the agent", s => { s.agent.id = "agent-2"; }],
    ["a field of the agent the card lacks", s => { s.agent.reasoningEffort = "high"; }], ["a field of the agent that is gone", s => { delete s.agent.modelMode; }],
    ["the company", s => { s.companyName = "B"; }], ["where the input is from", s => { s.inputFrom = []; }],
    ["the input", s => { s.input.sha256 = Z; }], ["an open input called hidden", s => { s.input = { hmac: Z, shown: s.input }; }], ["more about the input", s => { s.input.note = "x"; }],
    ["a cut value", s => { s.memory[0].sha256 = Z; }], ["the key of a value", s => { s.memory[0].key = "x"; }], ["the order of the values", s => { s.memory.reverse(); }],
    ["one value more", s => { s.memory.push(s.memory[0]); }], ["one value less", s => { s.memory.pop(); }],
    ["a hidden value called open", s => { s.memory[1] = { key: "typed", sha256: Z }; }], ["what is left of a hidden value", s => { s.memory[1].shown.sha256 = Z; }],
    ["more about a hidden value", s => { s.memory[1].text = "x"; }], ["more about what is left of it", s => { s.memory[1].shown.text = "x"; }],
    ["a hidden value without its code", s => { delete s.memory[1].hmac; }], ["a hidden value with words for a code", s => { s.memory[1].hmac = "the words"; }],
    ["the mode", s => { s.models.mode = "x"; }], ["the choice of a model", s => { s.models.autoSelection = true; }], ["where the model runs", s => { s.models.localEngine = true; }],
    ["whose keys pay", s => { s.models.ownerProviders = []; }], ["no keys where the card names some", s => { s.models.ownerProviders = null; }],
    ["a provider", s => { s.models.providers[0].provider = "x"; }], ["a model", s => { s.models.providers[1].model = "x"; }], ["an address", s => { s.models.providers[0].endpoint = "https://b.invalid"; }],
    ["the order of the providers", s => { s.models.providers.reverse(); }], ["one provider more", s => { s.models.providers.push(s.models.providers[1]); }],
    ["an address the card lacks", s => { s.models.providers[1].address = { hmac: Z }; }], ["no address where the card has one", s => { s.models.providers[0].address = null; }],
    ["an address in words", s => { s.models.providers[0].address = { hmac: "https://ai.example.invalid/x" }; }],
    ["the name of a connector", s => { s.connectors[0].name = "x"; }], ["its title", s => { s.connectors[0].title = "x"; }], ["its description", s => { s.connectors[0].description = "x"; }],
    ["its server", s => { s.connectors[0].server = "x"; }], ["its parameters", s => { s.connectors[0].parameters.sha256 = Z; }],
    ["a connector without its source", s => { delete s.connectors[0].source; }], ["a source in words", s => { s.connectors[0].source.hmac = "x"; }], ["more about the source", s => { s.connectors[0].source.note = "x"; }],
    ["one connector more", s => { s.connectors.push(s.connectors[0]); }], ["one connector less", s => { s.connectors = []; }],
    ["no plan", s => { delete s.planHash; }], ["a plan in words", s => { s.planHash = "the plan"; }],
    ["who typed the input, in words", s => { s.memberInput = "no"; }], ["not who typed the input", s => { delete s.memberInput; }],
    ["something of its own", s => { s.note = "x"; }],
  ])("is refused: %s", (_what, change) => {
    const raw = withText(change);
    expect(raw.signedText.text).not.toBe(TEXT);
    expect(proves(raw)).toBe(false);
  });

  it("is not refused for what a card cannot know", () => {
    for (const change of [(s: any) => { s.planHash = Z; }, (s: any) => { s.memberInput = !s.memberInput; }, (s: any) => { s.memory[1].hmac = Z; },
      (s: any) => { s.models.providers[0].address.hmac = Z; }, (s: any) => { s.connectors[0].source.hmac = Z; }]) expect(proves(withText(change))).toBe(true);
  });

  it("no owner's keys at all: null in the text, an empty list on the card", () => {
    const raw = withText(s => { s.models.ownerProviders = null; });
    raw.models.ownerProviders = [];
    expect(proves(raw)).toBe(true);
  });

  it.each<[string, (card: any) => void]>([
    ["the instructions", c => { c.agent.systemPrompt = "x"; }], ["a field of the agent", c => { c.agent.note = "x"; }], ["the company", c => { c.companyName = "x"; }],
    ["the input", c => { c.input.sha256 = Z; }], ["what is left of a hidden value", c => { c.memory[1].text = c.memory[1].text.replace("type", "tipe"); }],
    ["a hidden value called open", c => { c.memory[1] = { ...c.memory[1], redacted: false, sha256: Z }; }], ["an address", c => { c.models.providers[0].endpoint = null; }],
    ["the parameters", c => { c.connectors[0].parameters.sha256 = Z; }], ["the server", c => { c.connectors[0].server = "x"; }],
  ])("is refused when the card is changed instead: %s", (_what, change) => {
    expect(proves(withCard(change), HASH)).toBe(false);
  });

  it("a hidden value that is cut as well is only compared by its shape", () => {
    const raw = withCard(c => { c.memory[1] = { ...c.memory[1], text: c.memory[1].text.slice(0, 20), cut: true }; });
    expect(proves(raw, HASH)).toBe(true);
  });
});

it("a hidden value that names a fingerprint is not shown as what it names, wherever it stands", () => {
  const put: ((card: any, value: object) => void)[] = [(c, v) => { c.input = v; }, (c, v) => { c.memory[1] = { key: "typed", ...v }; }, (c, v) => { c.connectors[0].parameters = v; }];
  for (const at of put) for (const [cut, length] of [[false, 4], [true, 900]]) for (const named of [Z, sha(canonicalJson("Pay "))]) {
    const seen = (sha256: string | null) => showsWhatItNames(parseReviewCard(withCard(c => at(c, { text: "Pay ", length, cut, redacted: true, sha256 }))));
    expect(seen(null)).toBe(true);
    expect(seen(named)).toBe(false);
  }
});

it("a value is only shown as what it is: not with a key twice, another space or a line more", () => {
  const value = { a: 1, "10": ["ş", null, { z: 1.5 }], "2": true };
  const indented = JSON.stringify(value, null, 2);
  const seen = (text: string) => showsWhatItNames(parseReviewCard(withCard(c => {
    c.input = { text, length: text.length, cut: false, redacted: false, sha256: sha(canonicalJson(value)) }; })));
  expect(seen(indented)).toBe(true);
  for (const text of [indented + "\n", JSON.stringify(value), indented.replace('"a": 1', '"a": 9,\n  "a": 1')]) expect(seen(text)).toBe(false);
});
