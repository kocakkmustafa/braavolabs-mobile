import { hidden } from "./visibleText";

// KOD-07, contract version 2: the words a person adds to the rejection of a plan or spec (platform artifact-review.md).

/** Build flag, OFF. Needs a build whose native signer knows version 2; the server and the computer must know it too. */
export const reviewWordsEnabled = (): boolean =>
  process.env.EXPO_PUBLIC_ARTIFACT_REVIEW_WORDS === "1" && process.env.EXPO_PUBLIC_MOCK !== "1";

export const wordsVersion = "artifact-review.v2";
export const WORDS_MAX = 1000;
/** Code points, as the server counts them. */
export const wordsLength = (words: string): number => Array.from(words).length;
// What the server refuses: half pairs, signs that turn the writing direction, controls except tab and line feed.
const REFUSED = "[\\uD800-\\uDFFF\\u0000-\\u0008\\u000B-\\u001F\\u007F-\\u009F\\u202A-\\u202E\\u2066-\\u2069]";
const refused = new RegExp(REFUSED, "u");
const everyRefused = new RegExp(REFUSED, "gu");

/** What was typed or pasted without the signs that cannot be sent. The field shows this text, and this text is signed. */
export const cleanWords = (typed: string): string => typed.replace(/\r\n?/g, "\n").replace(everyRefused, "");
/** Whether a person can see anything in it. Blanks and signs without width say nothing. */
export const saysSomething = (words: string): boolean =>
  Array.from(words).some(sign => !!sign.trim() && !hidden(sign.codePointAt(0)!));
export const wordsFit = (words: string): boolean =>
  saysSomething(words) && wordsLength(words) <= WORDS_MAX && !refused.test(words);
