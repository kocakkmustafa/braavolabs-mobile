import { I18nManager, Platform } from "react-native";
import { LOCALE_OPTIONS, type Locale } from "./localeRegistry";

const RTL_LANGUAGES = ["ar", "ckb", "dv", "fa", "he", "iw", "ji", "ks", "lrc", "mzn", "nqo", "pnb", "ps", "sd", "syr", "ug", "ur", "yi"];
const RTL_SCRIPTS = ["adlm", "arab", "aran", "hebr", "mand", "nkoo", "rohg", "samr", "syrc", "thaa"];

/** Does Android lay out right to left for this device language ("he_IL", "iw_IL", "pa_PK_#Arab", "ks_IN_#Deva")? */
export function localeIsRtl(identifier: string | null | undefined): boolean {
  const [language = "", ...rest] = (identifier ?? "").toLowerCase().split(/[_-]+/);
  // Java writes the script after "#" and extensions behind it ("ar_EG_#u-nu-latn"): a digit style is no script.
  const extension = rest.findIndex((part) => /^#?[a-z0-9]$/.test(part));
  const script = (extension < 0 ? rest : rest.slice(0, extension))
    .map((part) => part.replace("#", "")).find((part) => /^[a-z]{4}$/.test(part));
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

/** The app must be started again before everything stands in the direction of this language. */
export function directionWaits(locale: Locale, os: string = Platform.OS, startedRtl: boolean = I18nManager.isRTL): boolean {
  const wanted = os === "android" ? layoutIsRtl(locale, os) : LOCALE_OPTIONS.some((option) => option.code === locale && option.rtl === true);
  return wanted !== startedRtl;
}
