import { hidden, visible, type Piece } from "./visibleText";

/** How a text somebody agrees to is drawn.
 * `line`: a value of one line (a name, a title). A line break in it is drawn as a sign, so it cannot make a row of its own.
 * `strict`: for a command. Doubled and edge spaces and tabs are drawn as signs.
 * `prose`: for a draft of a message. Signs that belong to an emoji, to a no-break space where typography uses one, or to
 * Persian, Hindi and Japanese writing stay as they are.
 * `emoji`: for the description of an approval. Only the sign that asks for the picture form of an emoji stays as it is. */
export interface ExactOptions { line?: boolean; strict?: boolean; prose?: boolean; emoji?: boolean }

const EMOJI = /[©®‼⁉™ℹ↔-↙↩↪⌚⌛⌨⏏⏩-⏳⏸-⏺Ⓜ▪▫▶◀◻-◾☀-➿⤴⤵⬅-⬇⬛⬜⭐⭕〰〽㊗㊙\u{1f000}-\u{1f3fa}\u{1f400}-\u{1faff}]/u;
const SKIN = /[\u{1f3fb}-\u{1f3ff}]/u;
// What follows a joiner in the emoji sequences that exist: people, hearts, trades, and the signs of a few others.
const JOINED = /[↔↕☠♀♂⚕⚖⚧✈❤➡⬛\u{1f308}\u{1f32b}\u{1f33e}\u{1f373}\u{1f37c}\u{1f384}\u{1f393}\u{1f3a4}\u{1f3a8}\u{1f3eb}\u{1f3ed}\u{1f430}\u{1f466}-\u{1f469}\u{1f48b}\u{1f4a5}\u{1f4a8}\u{1f4ab}\u{1f4bb}\u{1f4bc}\u{1f525}\u{1f527}\u{1f52c}\u{1f5e8}\u{1f680}\u{1f692}\u{1f7e9}\u{1f7eb}\u{1f91d}\u{1f9af}-\u{1f9b3}\u{1f9bc}\u{1f9bd}\u{1f9d1}\u{1f9d2}\u{1fa70}\u{1fa79}\u{1faef}]/u;
const ARABIC = /[ؠ-يٮٯٱ-ۓەۮۯۺ-ۿݐ-ݿࢠ-ࣉ]/;

// Arabic letters that join the letter after them. After any other (alef, dal, reh, waw) a non-joiner changes nothing to see.
const JOINS = /[ؠئبت-خس-ؿف-هىيٮٯٸ-ڇښ-ڿہۂیێېۑۺ-ۼۿݐ-ݘݜ-ݪݭ-ݰݲݵ-ݷݺ-ݿࢠ-ࢩࢯࢰࢳ-ࢸࢺ-ࣈ]/;
const UNJOINED = /[ءٴ]/;
const VOWEL_SIGN = /[ً-ْٰ]/;
// An address, a path, the name of a file or a site: an unseen character makes it another one.
const ADDRESS = /[@/\\]|[:?&=][^\s]|[^\s][.。．｡][^\s]/;
const DIGIT = /[0-9٠-٩۰-۹०-९]/;
// What stands after a number: a sign or a short unit, as a word of its own.
const UNIT = /^(?:[%‰€$£¥₺₹₽₩]|°[CF]?|[A-Z]{3}|TL|kr|[kKMGT]?B|[kcm]?m|[km]?g|[mc]?l|km\/h|ms|min|s|h|[km]?W|kWh|Hz|px|pt)(?![\p{L}\p{N}@/\\])/u;
const BEFORE_NUMBER = /[€$£¥₺₹₽₩§№]/;
const CJK = /[、-〩〰-〽ぁ-ゖ゛-ヿ㐀-䶿一-鿿豈-﫿！-ﾟ]/;
const DEVANAGARI = /[क-हक़-य़]/;
// The three flags that are written with tags: England, Scotland and Wales.
const FLAGS = ["gbeng", "gbsct", "gbwls"].map(name =>
  Array.from(name, sign => String.fromCodePoint(0xe0000 + sign.charCodeAt(0))).join("") + "\u{e007f}");
const isTag = (char: string | undefined) => !!char && char.codePointAt(0)! >= 0xe0000 && char.codePointAt(0)! <= 0xe0fff;
const isSpace = (char: string | undefined) => char === undefined || /\s/.test(char);

const WORD_CHARS = 100;
/** Whether the word around `i`, up to the spaces beside it, can be an address. No ordinary word is as long as the limit:
 * one that is counts as an address, and a long text without spaces is not read again for each of its signs. */
function inAddress(chars: string[], i: number): boolean {
  let from = i, to = i;
  while (!isSpace(chars[from - 1])) if (i - --from > WORD_CHARS) return true;
  while (!isSpace(chars[to + 1])) if (++to - i > WORD_CHARS) return true;
  return ADDRESS.test(chars.slice(from, to + 1).join(""));
}

/** Whether the unseen character at `i` is where ordinary writing puts it. */
function ordinary(chars: string[], i: number): boolean {
  const before = chars[i - 1] ?? "", after = chars[i + 1] ?? "";
  const seen = (char: string) => char !== "" && !/\s/.test(char) && !hidden(char.codePointAt(0)!);
  if (isTag(chars[i])) {
    let from = i, to = i;
    while (i - from < 8 && isTag(chars[from - 1])) from--;
    while (to - i < 8 && isTag(chars[to + 1])) to++;
    return chars[from - 1] === "\u{1f3f4}" && FLAGS.includes(chars.slice(from, to + 1).join(""));
  }
  switch (chars[i].codePointAt(0)) {
    // A no-break space: in or after a number, inside French quotation marks, before French punctuation.
    case 0xa0: {
      if (!seen(before) || !seen(after)) return false;
      const next = chars.slice(i + 1, i + 12).join("");
      return before === "«" || after === "»" || (DIGIT.test(before) && (DIGIT.test(after) || UNIT.test(next))) ||
        (BEFORE_NUMBER.test(before) && DIGIT.test(after)) ||
        (/^[;:!?]+(?:$|[\s)\]"'»”’])/.test(next) && !inAddress(chars, i - 1));
    }
    // The Persian non-joiner: only where it keeps two letters apart that would join.
    case 0x200c: {
      let at = i - 1;
      while (VOWEL_SIGN.test(chars[at] ?? "")) at--;
      return JOINS.test(chars[at] ?? "") && ARABIC.test(after) && !UNJOINED.test(after) && !inAddress(chars, i);
    }
    // A wide space: one or two at the start of a paragraph, or one in Japanese or Chinese text.
    case 0x3000: {
      if (CJK.test(before) && CJK.test(after)) return true;
      const first = before === chars[i] ? i - 1 : i, last = after === chars[i] ? i + 1 : i;
      return last - first < 2 && (first === 0 || chars[first - 1] === "\n") && seen(chars[last + 1] ?? "");
    }
    // The picture form of a sign.
    case 0xfe0f: return EMOJI.test(before) || (/[0-9#*]/.test(before) && after.codePointAt(0) === 0x20e3);
    // The joiner of an emoji; in Hindi, between the sign that takes the vowel away and a consonant.
    case 0x200d: return (before === "्" && DEVANAGARI.test(after)) ||
      (EMOJI.test(before.codePointAt(0) === 0xfe0f || SKIN.test(before) ? chars[i - 2] ?? "" : before) && JOINED.test(after));
    default: return false;
  }
}

// Signs that are drawn as text unless the picture form is asked for.
const TEXT_SIGN = /[©®‼⁉™ℹ↔-↙↩↪⌨⏏⏭-⏯⏱⏲⏸-⏺Ⓜ▪▫▶◀◻◼☀-☄☎☑☘☝☠☢☣☦☪☮☯☸-☺♀♂♟♠♣♥♦♨♻♾⚒⚔-⚗⚙⚛⚜⚠⚧⚰⚱⛈⛏⛑⛓⛩⛰⛱⛴⛷-⛹✂✈✉✌✍✏✒✔✖✝✡✳✴❄❇❣❤➡⤴⤵⬅-⬇〰〽㊗㊙\u{1f170}\u{1f171}\u{1f17e}\u{1f17f}\u{1f202}\u{1f237}\u{1f321}\u{1f324}-\u{1f32c}\u{1f336}\u{1f37d}\u{1f396}\u{1f397}\u{1f399}-\u{1f39b}\u{1f39e}\u{1f39f}\u{1f3cb}-\u{1f3ce}\u{1f3d4}-\u{1f3df}\u{1f3f3}\u{1f3f5}\u{1f3f7}\u{1f43f}\u{1f441}\u{1f4fd}\u{1f549}\u{1f54a}\u{1f56f}\u{1f570}\u{1f573}-\u{1f579}\u{1f587}\u{1f58a}-\u{1f58d}\u{1f590}\u{1f5a5}\u{1f5a8}\u{1f5b1}\u{1f5b2}\u{1f5bc}\u{1f5c2}-\u{1f5c4}\u{1f5d1}-\u{1f5d3}\u{1f5dc}-\u{1f5de}\u{1f5e1}\u{1f5e3}\u{1f5e8}\u{1f5ef}\u{1f5f3}\u{1f5fa}\u{1f6cb}\u{1f6cd}-\u{1f6cf}\u{1f6e0}-\u{1f6e5}\u{1f6e9}\u{1f6f0}\u{1f6f3}]/u;
/** Whether the character at `i` only asks for the picture form of the sign before it, once. */
const picture = (chars: string[], i: number): boolean => chars[i] === "️" && chars[i + 1] !== "️" &&
  (TEXT_SIGN.test(chars[i - 1] ?? "") || (/[0-9#*]/.test(chars[i - 1] ?? "") && chars[i + 1] === "⃣"));

/** The text in runs: as it is, or a sign that stands for one character nobody could see. A new line only ever begins a plain run. */
export function exactPieces(text: string, { line, strict, prose, emoji }: ExactOptions = {}): Piece[] {
  const chars = Array.from(text);
  const plain = (value: string): Piece => ({ text: value, mark: false });
  let at = 0;
  return visible(text, line).flatMap(piece => {
    if (!piece.mark) {
      // The line break itself was counted with its sign.
      at += Array.from(piece.text).length - (piece.text.startsWith("\n") ? 1 : 0);
      return [piece];
    }
    const i = at++;
    if (piece.text === "↵") return line ? [piece] : [];
    if (piece.text === "␣" || piece.text === "⇥") return strict ? [piece] : [plain(chars[i])];
    return (prose && ordinary(chars, i)) || (emoji && picture(chars, i)) ?[plain(chars[i])] : [piece];
  }).reduce<Piece[]>((runs, piece) => {
    const last = runs[runs.length - 1];
    if (last && !last.mark && !piece.mark && !piece.text.startsWith("\n")) last.text += piece.text;
    else runs.push({ ...piece });
    return runs;
  }, []);
}

type Say = (key: string, vars?: Record<string, string | number>) => string;
const SPOKEN: Record<string, string> = { "↵": "exact.lineEnd", "␣": "exact.space", "⇥": "exact.tab" };
/** The same text for a screen reader: a drawn sign is named, so it is not taken for the same letters in the text. */
export const spokenText = (text: string, say: Say, options?: ExactOptions): string => exactPieces(text, options)
  .map(({ text: part, mark }) => !mark ? part : ` ${SPOKEN[part] ? say(SPOKEN[part]) : say("exact.sign", { code: part.slice(1, -1) })} `).join("");

const BRIEF_CHARS = 600;
const BRIEF_LINES = 12;
/** A value the server should send as text. Another shape is shown as it came and never breaks the screen. */
export const asText = (value: unknown): string =>
  typeof value === "string" ? value : value === null || value === undefined ? "" : JSON.stringify(value) ?? String(value);
/** The text when it is short enough to be read in a list, else its beginning. Nobody agrees to a text on its beginning alone. */
export function brief(value: unknown): { text: string; whole: boolean } {
  const text = asText(value);
  const start = Array.from(text.slice(0, BRIEF_CHARS * 2)).slice(0, BRIEF_CHARS).join("").split("\n").slice(0, BRIEF_LINES).join("\n");
  return { text: start, whole: start === text };
}

const NAMED_CHARS = 120;
/** What an approval is about, for the dialog that asks for the yes: one line, every unseen character as its sign.
 * Short unless `max` says otherwise: the whole text stands on the card behind the dialog. */
export function named(value: unknown, max = NAMED_CHARS): string {
  const start = Array.from(asText(value).trim().slice(0, max * 4));
  const signs = Array.from(exactPieces(start.join(""), { line: true, emoji: true })
    .map(({ text, mark }) => mark && text === "↵" ? " ↵ " : text).join(""));
  return signs.length > max ? `${signs.slice(0, max).join("")}…` : signs.join("");
}
