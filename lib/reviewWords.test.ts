import { expect, it, vi } from "vitest";
import { vectors } from "./artifactReviewVectors";
import { cleanWords, reviewWordsEnabled, saysSomething, wordsFit, wordsLength } from "./reviewWords";

it.each(vectors.wordsCases)("says the same as the server about words case %#: $ok", ({ words, ok }) => { expect(wordsFit(words)).toBe(ok); });

it("leaves out only what cannot be sent", () => {
  for (const { words, ok } of vectors.wordsCases) {
    const clean = cleanWords(words);
    if (ok) expect(clean).toBe(words);
    if (saysSomething(clean) && wordsLength(clean) <= 1000) expect(wordsFit(clean)).toBe(true);
  }
  expect(cleanWords("a\r\nb\rc\u202ed\ud83d\u0000\u001b[1m\te")).toBe("a\nb\ncd[1m\te");
  expect(cleanWords(vectors.v2.words)).toBe(vectors.v2.words);
});

it("counts nothing a person cannot see as words", () => {
  for (const nothing of ["", " \n\t", "\u200b", "\u2060 \ufeff", "\u3164"]) expect(saysSomething(nothing)).toBe(false);
  for (const words of ["x", ".", "👍", "\u200bما"]) expect(saysSomething(words)).toBe(true);
});

it("is off unless the build says 1", () => {
  for (const [value, on] of [[undefined, false], ["true", false], ["0", false], ["1", true]] as const) {
    vi.stubEnv("EXPO_PUBLIC_ARTIFACT_REVIEW_WORDS", value);
    expect(reviewWordsEnabled()).toBe(on);
  }
  vi.stubEnv("EXPO_PUBLIC_MOCK", "1");
  expect(reviewWordsEnabled()).toBe(false);
  vi.unstubAllEnvs();
});
