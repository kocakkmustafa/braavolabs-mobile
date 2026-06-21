import { t } from "./i18n";

/**
 * Localized relative time. Reads the active locale at call time via t();
 * components that show timestamps re-render on locale change (they hold
 * a useT()/useLocale subscription), so the value follows Settings →
 * Language without a restart.
 */
export function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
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
