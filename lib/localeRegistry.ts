/** Approved UI translation scope; this does not activate a country or store. */
export const SUPPORTED_LOCALES = ["tr", "en", "es-419", "pt-BR", "de", "fr", "ja", "ar", "it", "ko", "id", "pl", "hi", "zh-Hans"] as const;
export type Locale = typeof SUPPORTED_LOCALES[number];
export const LOCALE_OPTIONS: ReadonlyArray<{ code: Locale; name: string; native: string; rtl?: boolean }> = [
  { code: "en", name: "English", native: "English" },
  { code: "tr", name: "Turkish", native: "Türkçe" },
  { code: "es-419", name: "Latin American Spanish", native: "Español (Latinoamérica)" },
  { code: "pt-BR", name: "Brazilian Portuguese", native: "Português (Brasil)" },
  { code: "de", name: "German", native: "Deutsch" },
  { code: "fr", name: "French", native: "Français" },
  { code: "ja", name: "Japanese", native: "日本語" },
  { code: "ar", name: "Arabic", native: "العربية", rtl: true },
  { code: "it", name: "Italian", native: "Italiano" },
  { code: "ko", name: "Korean", native: "한국어" },
  { code: "id", name: "Indonesian", native: "Bahasa Indonesia" },
  { code: "pl", name: "Polish", native: "Polski" },
  { code: "hi", name: "Hindi", native: "हिन्दी" },
  { code: "zh-Hans", name: "Simplified Chinese", native: "简体中文" },
];

/** Validate tags before selecting the one supported variant of each language. */
export function resolveLocale(raw: unknown): Locale | null {
  if (typeof raw !== "string" || raw.length > 64) return null;
  let tag = raw.trim().replace(/_/g, "-");
  if (!/^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(tag)) return null;
  try {
    if (typeof Intl !== "undefined" && typeof Intl.getCanonicalLocales === "function") tag = Intl.getCanonicalLocales(tag)[0] ?? "";
    else if (tag.split("-").slice(1).some((part, i, rest) => part.length === 1 && (!rest[i + 1] || rest[i + 1].length === 1))) return null;
  } catch { return null; }
  const parts = tag.toLowerCase().split("-");
  const extensionIndex = parts.findIndex((part, i) => i > 0 && part.length === 1);
  const core = extensionIndex < 0 ? parts : parts.slice(0, extensionIndex);
  const language = parts[0] === "in" ? "id" : parts[0];
  if (language === "zh") {
    const script = core.slice(1).find(part => /^[a-z]{4}$/.test(part));
    const region = core.slice(1).find(part => /^[a-z]{2}$/.test(part));
    if (script === "hant" || (!script && ["tw", "hk", "mo"].includes(region ?? ""))) return null;
    return !script || script === "hans" ? "zh-Hans" : null;
  }
  if (language === "es") return "es-419";
  if (language === "pt") return "pt-BR";
  return SUPPORTED_LOCALES.find(locale => locale.toLowerCase() === language) ?? null;
}
