import { turnsNumbers } from "./visibleText";

/**
 * Paths, URLs, e-mail addresses, commands and tool identifiers are LTR data even in an RTL locale (ar).
 * Spread LTR_TEXT into the Text style that carries such a value; the text itself is never changed.
 */
export const LTR_TEXT = { writingDirection: "ltr" } as const;

/**
 * Android ignores writingDirection: every line takes the direction of its first strong sign, and in an Arabic layout a line
 * without one ("{", "],", "(1)", "12 34") runs right to left with its brackets mirrored. A left-to-right mark at the start
 * of the line settles it on both systems. The marks are only for what is DRAWN: never sign, compare, send or copy such a text.
 */
const LRM = String.fromCharCode(0x200e);
// Left to right whatever the letters are, up to the closing sign.
const LRO = String.fromCharCode(0x202d);
const PDF = String.fromCharCode(0x202c);
// Strong letters only (bidi classes R and AL). The digits, commas, percent signs and vowel signs of these blocks are weak or
// neutral: they give a line no direction.
const RTL_LETTER = new RegExp("[" + [
  "\\u05be\\u05c0\\u05c3\\u05c6\\u05d0-\\u05ea\\u05ef-\\u05f4", // Hebrew
  "\\u0608\\u060b\\u060d\\u061b\\u061d-\\u064a\\u066d-\\u066f\\u0671-\\u06d5\\u06e5\\u06e6\\u06ee\\u06ef\\u06fa-\\u070d", // Arabic
  "\\u0710\\u0712-\\u072f\\u074d-\\u07a5\\u07b1\\u07c0-\\u07ea\\u07f4\\u07f5\\u07fa\\u07fe-\\u0815\\u081a\\u0824\\u0828\\u0830-\\u0858\\u085e-\\u088e\\u08a0-\\u08c9",
  "\\ufb1d\\ufb1f-\\ufb28\\ufb2a-\\ufd3d\\ufd50-\\ufdc7\\ufdf0-\\ufdfc\\ufe70-\\ufefc",
  "\\u{10800}-\\u{1091e}\\u{10920}-\\u{10a00}\\u{10a10}-\\u{10b38}\\u{10b40}-\\u{10d23}\\u{10d40}-\\u{10e5f}\\u{10e80}-\\u{10fff}",
  "\\u{1e800}-\\u{1e8cf}\\u{1e900}-\\u{1e943}\\u{1e94b}-\\u{1eeef}\\u{1ef00}-\\u{1efff}",
].join("") + "]", "u");
// A digit of any of these writings, or a letter that is not written from right to left. Spaces, punctuation, symbols, signs
// drawn over a letter and pictures are neither.
const OTHER_RUN = new RegExp("[0-9\\u0660-\\u0669\\u06f0-\\u06f9]|[^" + [
  "\\s!-/:-@\\[-`{-\\u00a9\\u00ab-\\u00b1\\u00b4\\u00b6-\\u00b8\\u00bb-\\u00bf\\u00d7\\u00f7\\u0300-\\u036f", // Latin
  "\\u0590-\\u08ff\\ufb1d-\\ufdff\\ufe70-\\ufeff\\u{10800}-\\u{10fff}\\u{1e800}-\\u{1efff}", // right to left
  "\\u2000-\\u206f\\u20a0-\\u20ff\\u2190-\\u2bff\\u3000-\\u303f\\ufe00-\\ufe0f\\u{1f000}-\\u{1faff}", // signs and pictures
].join("") + "]", "u");
const PUNCTUATION = /[!-/:-@[-`{-~\u060c]/;

/** The sign each line of a text starts with. "ltr": commands, code, paths, addresses, JSON. "auto": a line with Arabic or Hebrew letters keeps its own direction. */
export const lineSigns = (text: string, dir: "ltr" | "auto"): string[] =>
  text.split("\n").map(line => dir === "ltr" || !RTL_LETTER.test(line) ? LRM : "");

/** The text as it is drawn, with the sign of each line. */
export const drawnLines = (text: string, dir: "ltr" | "auto" = "ltr"): string => {
  const signs = lineSigns(text, dir);
  return text.split("\n").map((line, i) => signs[i] + line).join("\n");
};

/** Whether one line is read in another order than it is written: letters from right to left beside digits or letters of another
 * writing. A sign at the start of the line does not settle that. In a left-to-right line, two such words with a sign between
 * them change places too, and so do two Arabic numbers without any letter. Such a line is drawn a second time, in its own
 * order (`inOrder`). */
export const reordersLine = (line: string, dir: "ltr" | "auto"): boolean => turnsNumbers(line) || (RTL_LETTER.test(line) &&
  (OTHER_RUN.test(line) || (dir === "ltr" && line.split(RTL_LETTER).slice(1, -1).some(between => PUNCTUATION.test(between)))));

/** A piece of one line, drawn left to right in the order it is written, whatever its letters. Only for what is drawn. */
export const inOrder = (piece: string): string => LRO + piece + PDF;
/** What a line drawn with `inOrder` starts with. */
export const ORDER_LINE = LRM;
