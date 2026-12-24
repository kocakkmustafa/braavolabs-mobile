import { hidden, visible, type Piece } from "./visibleText";

/** How a text somebody agrees to is drawn.
 * `line`: a value of one line (a name, a title). A line break in it is drawn as a sign, so it cannot make a row of its own.
 * `strict`: for a command. Doubled and edge spaces and tabs are drawn as signs.
 * `prose`: for a draft of a message. Signs that belong to an emoji, to a no-break space between words or to Persian spelling stay as they are. */
export interface ExactOptions { line?: boolean; strict?: boolean; prose?: boolean }

const EMOJI = /[©®‼⁉™ℹ↔-↙↩↪⌚⌛⌨⏏⏩-⏳⏸-⏺Ⓜ▪▫▶◀◻-◾☀-➿⤴⤵⬅-⬇⬛⬜⭐⭕〰〽㊗㊙\u{1f000}-\u{1f3fa}\u{1f400}-\u{1faff}]/u;
const SKIN = /[\u{1f3fb}-\u{1f3ff}]/u;
// What follows a joiner in the emoji sequences that exist: people, hearts, trades, and the signs of a few others.
const JOINED = /[↔↕☠♀♂⚕⚖⚧✈❤➡⬛\u{1f308}\u{1f32b}\u{1f33e}\u{1f373}\u{1f37c}\u{1f384}\u{1f393}\u{1f3a4}\u{1f3a8}\u{1f3eb}\u{1f3ed}\u{1f430}\u{1f466}-\u{1f469}\u{1f48b}\u{1f4a5}\u{1f4a8}\u{1f4ab}\u{1f4bb}\u{1f4bc}\u{1f525}\u{1f527}\u{1f52c}\u{1f5e8}\u{1f680}\u{1f692}\u{1f7e9}\u{1f7eb}\u{1f91d}\u{1f9af}-\u{1f9b3}\u{1f9bc}\u{1f9bd}\u{1f9d1}\u{1f9d2}\u{1fa70}\u{1fa79}\u{1faef}]/u;
const ARABIC = /[ؠ-يٮٯٱ-ۓەۮۯۺ-ۿݐ-ݿࢠ-ࣉ]/;

/** Whether the unseen character at `i` is where ordinary writing puts it. */
function ordinary(chars: string[], i: number): boolean {
  const before = chars[i - 1] ?? "", after = chars[i + 1] ?? "";
  const seen = (char: string) => char !== "" && !/\s/.test(char) && !hidden(char.codePointAt(0)!);
  switch (chars[i].codePointAt(0)) {
    // A no-break space, the Persian non-joiner, the picture form of a sign, the joiner of an emoji.
    case 0xa0: return seen(before) && seen(after);
    case 0x200c: return ARABIC.test(before) && ARABIC.test(after);
    case 0xfe0f: return EMOJI.test(before) || (/[0-9#*]/.test(before) && after.codePointAt(0) === 0x20e3);
    case 0x200d: return EMOJI.test(before.codePointAt(0) === 0xfe0f || SKIN.test(before) ? chars[i - 2] ?? "" : before) && JOINED.test(after);
    default: return false;
  }
}

/** The text in runs: as it is, or a sign that stands for one character nobody could see. A new line only ever begins a plain run. */
export function exactPieces(text: string, { line, strict, prose }: ExactOptions = {}): Piece[] {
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
    return prose && ordinary(chars, i) ? [plain(chars[i])] : [piece];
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
/** The text when it is short enough to be read in a list, else its beginning. Nobody agrees to a text on its beginning alone. */
export function brief(text: string): { text: string; whole: boolean } {
  const start = Array.from(text.slice(0, BRIEF_CHARS * 2)).slice(0, BRIEF_CHARS).join("").split("\n").slice(0, BRIEF_LINES).join("\n");
  return { text: start, whole: start === text };
}
