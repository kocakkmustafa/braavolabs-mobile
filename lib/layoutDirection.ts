import { I18nManager, Platform } from "react-native";
import { LOCALE_OPTIONS, type Locale } from "./localeRegistry";

const RTL_LANGUAGES = ["ar", "ckb", "dv", "fa", "he", "iw", "ji", "ks", "nqo", "pnb", "ps", "sd", "syr", "ug", "ur", "yi"];
const RTL_SCRIPTS = ["adlm", "arab", "aran", "hebr", "mand", "nkoo", "rohg", "samr", "syrc", "thaa"];

/** Does Android lay out right to left for this device language ("he_IL", "iw_IL", "pa_PK_#Arab", "ks_IN_#Deva")? */
export function localeIsRtl(identifier: string | null | undefined): boolean {
  const [language = "", ...rest] = (identifier ?? "").toLowerCase().split(/[_-]+/);
  const script = rest.map((part) => part.replace("#", "")).find((part) => /^[a-z]{4}$/.test(part));
  return script ? RTL_SCRIPTS.includes(script) : RTL_LANGUAGES.includes(language);
}

/**
 * The reading direction the screen is laid out in right now.
 *
 * `I18nManager.isRTL` is read once when the app starts and never changes. After a change to or from Arabic
 * (`setLocale` calls `forceRTL`) Android turns the layout at once, so code that does its own pixel arithmetic has
 * to follow the native rule there: right to left when the app forces it (Arabic chosen), or when the DEVICE language
 * is right to left, whatever language the app speaks. iOS keeps the old layout until the app is started again, so
 * there the start value is still the truth.
 */
export function layoutIsRtl(
  locale: Locale,
  os: string = Platform.OS,
  startedRtl: boolean = I18nManager.isRTL,
  device: string | null | undefined = I18nManager.getConstants?.().localeIdentifier,
): boolean {
  if (os !== "android") return startedRtl;
  return LOCALE_OPTIONS.some((option) => option.code === locale && option.rtl === true) || localeIsRtl(device);
}
