/**
 * Paths, URLs, e-mail addresses, commands and tool identifiers are LTR data even in an RTL locale (ar).
 * Spread LTR_TEXT into the Text style that carries such a value; the text itself is never changed.
 */
export const LTR_TEXT = { writingDirection: "ltr" } as const;
