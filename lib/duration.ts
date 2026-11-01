import { getLocale } from "./i18n";

/** API duration is milliseconds; preserve the unit, locale and unknown state. */
export function durationMilliseconds(value: unknown): string {
  if ((typeof value !== "number" && typeof value !== "string") || typeof value === "string" && value.trim() === "") return "—";
  const seconds = Number(value) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  try { return new Intl.NumberFormat(getLocale(), { style: "unit", unit: "second", unitDisplay: "short", maximumFractionDigits: 1 }).format(seconds); }
  catch { return `${seconds.toFixed(1)} s`; }
}
