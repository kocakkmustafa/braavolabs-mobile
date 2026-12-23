import { I18nManager, Platform } from "react-native";
import { LOCALE_OPTIONS, type Locale } from "./localeRegistry";

/**
 * The reading direction the screen is laid out in right now.
 *
 * `I18nManager.isRTL` is read once when the app starts and never changes. After a change to or from Arabic
 * (`setLocale` calls `forceRTL`) Android turns the layout at once, so code that does its own pixel arithmetic has
 * to follow the language; iOS keeps the old layout until the app is started again, so there the start value is
 * still the truth.
 */
export function layoutIsRtl(
  locale: Locale,
  os: string = Platform.OS,
  startedRtl: boolean = I18nManager.isRTL,
): boolean {
  if (os !== "android") return startedRtl;
  return LOCALE_OPTIONS.some((option) => option.code === locale && option.rtl === true);
}
