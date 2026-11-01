import { t } from "./i18n";

/**
 * Localized relative time. Reads the active locale at call time via t();
 * components that show timestamps re-render on locale change (they hold
 * a useT()/useLocale subscription), so the value follows Settings →
 * Language without a restart.
 */
export function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "—";
  if (seconds < 0) return timeUntil(dateStr) ?? "—";
  if (seconds < 60) return t("time.justNow");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("time.minutesAgo", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("time.hoursAgo", { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return t("time.daysAgo", { n: days });
  const months = Math.floor(days / 30);
  if (months < 12) return t("time.monthsAgo", { n: months });
  return t("time.yearsAgo", { n: Math.floor(months / 12) });
}

/**
 * Localized time UNTIL a future instant ("in 4h"). Mirrors timeAgo() and
 * shares its locale-at-call-time behaviour.
 *
 * A past timestamp is NOT reformatted as a negative or clamped to "soon":
 * a scheduled job whose next run is in the past means the scheduler is
 * behind, and hiding that behind "in 0m" would turn a real symptom into a
 * calm-looking caption. Callers get null and fall back to the last run.
 */
export function timeUntil(dateStr: string): string | null {
  const seconds = Math.floor((new Date(dateStr).getTime() - Date.now()) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 60) return t("time.soon");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("time.inMinutes", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("time.inHours", { n: hours });
  return t("time.inDays", { n: Math.floor(hours / 24) });
}
