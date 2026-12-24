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
const LRM = "\u200e";
const RTL_LETTER = /[\u0590-\u05ff\u0600-\u065f\u066a-\u06ef\u06fa-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/** The sign each line of a text starts with. "ltr": commands, code, paths, addresses, JSON. "auto": a line with Arabic or Hebrew letters keeps its own direction. */
export const lineSigns = (text: string, dir: "ltr" | "auto"): string[] =>
  text.split("\n").map(line => dir === "ltr" || !RTL_LETTER.test(line) ? LRM : "");

/** The text as it is drawn, with the sign of each line. */
export const drawnLines = (text: string, dir: "ltr" | "auto" = "ltr"): string => {
  const signs = lineSigns(text, dir);
  return text.split("\n").map((line, i) => signs[i] + line).join("\n");
};
