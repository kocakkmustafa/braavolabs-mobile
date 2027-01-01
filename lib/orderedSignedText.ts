import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";
import { canonicalJson } from "./callerStatement";
import type { ReviewCard, Shown } from "./orderedReviewParse";
import { encodeText } from "./sealedCompanion";

// EKP-08: the text the hash of an ordered review is made of (platform docs/ordered-review.md, "The signed text").
// ordered-review-v4.fixture.json is the platform's own card with its text and hash.
const HEX = /^[a-f0-9]{64}$/;
const digestOf = (value: unknown) => bytesToHex(sha256(encodeText(canonicalJson(value))));

/**
 * Whether `text`, as it is drawn, is the value that `named` is the digest of: the text of a string is the string itself, of
 * everything else its indented JSON, exactly as the platform writes it (ordered-review-view.ts `shown`).
 */
function isTextOf(text: string, named: string): boolean {
  if (digestOf(text) === named) return true;
  try {
    const value: unknown = JSON.parse(text);
    return digestOf(value) === named && JSON.stringify(value, null, 2) === text;
  } catch { return false; }
}

/**
 * A value that is cut says so on the screen, and its fingerprint is of more than what is there. A hidden one says so too and
 * names no fingerprint: there is nothing on the screen or in the signed text that one could be compared with.
 */
const isWhatItNames = ({ text, cut, redacted, sha256: named }: Shown) => redacted ? named === null : cut || (named !== null && isTextOf(text, named));
export const showsWhatItNames = (card: ReviewCard) => [card.input, ...card.memory, ...card.connectors.map(c => c.parameters)].every(isWhatItNames);

type Said = Record<string, unknown> | null | undefined;
const no = (): never => { throw new Error("Not the signed text"); };
const hex = (value: unknown) => typeof value === "string" && HEX.test(value) ? value : no();
const keyed = (value: unknown) => ({ hmac: hex((value as Said)?.hmac) });

/** The text as this card makes it. Only what a card cannot know is taken from what was `said`, and only in its fixed shape. */
function textOf(card: ReviewCard, said: any): string {
  const value = (shown: Shown, there: any) => {
    if (!shown.redacted) return { sha256: shown.sha256 };
    const open = hex(there?.shown?.sha256);
    // What is left of a value after hiding is on the screen: it has to be that. A cut one cannot be compared.
    return shown.cut || isTextOf(shown.text, open) ? { ...keyed(there), shown: { sha256: open } } : no();
  };
  const { mode, autoSelection, localEngine, ownerProviders, providers } = card.models;
  return canonicalJson({
    runId: card.runId, stepIndex: card.stepIndex, attempt: card.attempt, planHash: hex(said?.planHash),
    step: card.step, agent: card.agent, companyName: card.companyName, inputFrom: card.inputFrom,
    memberInput: typeof said.memberInput === "boolean" ? said.memberInput : no(),
    input: value(card.input, said.input),
    memory: card.memory.map((m, i) => ({ key: m.key, ...value(m, said.memory?.[i]) })),
    models: { mode, autoSelection, localEngine, ownerProviders: said.models?.ownerProviders === null && !ownerProviders.length ? null : ownerProviders,
      providers: providers.map((p, i) => ({ ...p, address: p.endpoint === null ? null : keyed(said.models?.providers?.[i]?.address) })) },
    connectors: card.connectors.map((c, i) => ({ ...c, parameters: value(c.parameters, said.connectors?.[i]?.parameters), source: keyed(said.connectors?.[i]?.source) })),
  });
}

/**
 * Whether `actionHash` is the hash of the text that came with the card, and that text says exactly what the card does.
 * True without a text too: a server from before version 4 sends none, and a review from before it has none. A text in a
 * form this app does not know proves nothing.
 */
export function provesHash(raw: unknown, card: ReviewCard, actionHash: unknown): boolean {
  const signed = (raw as { signedText?: { version?: unknown; text?: unknown } | null }).signedText;
  if (signed === undefined || signed === null) return true;
  const { version, text } = signed;
  if (version !== 4 || typeof text !== "string") return false;
  if (`v1:${bytesToHex(sha256(concatBytes(encodeText("ordered-review.v4\n"), encodeText(text))))}` !== actionHash) return false;
  // Written again from the card it is the same text: no part is missing, none is added or named twice.
  try { return textOf(card, JSON.parse(text)) === text; } catch { return false; }
}
