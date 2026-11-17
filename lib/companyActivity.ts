import { describeAction, iconForAction, type ThemeColors } from "./theme";
import { t } from "./i18n";
import type { CompanyActivityItem } from "./api";

/**
 * Presentation model for the sanitized company activity feed
 * (`GET /companies/:id/activity-feed`). No payload dependency.
 *
 * - Known audit actions use the existing localized verb (describeAction).
 * - Unknown actions show the server `summary` as-is. Known limit: that label
 *   is a fixed ENGLISH string from the platform allowlist (`Event (action)`
 *   for unknown actions) and is not translated client-side.
 * - Actor identity is never shown: "system" -> "Sistem", anything else ->
 *   "Ekip üyesi" (localized via companyDetail.actor* keys).
 */
export function companyActivityActor(actor: string | undefined): string {
  if (!actor) return "";
  return actor === "system" ? t("companyDetail.actorSystem") : t("companyDetail.actorMember");
}

export function companyActivityPresentation(item: CompanyActivityItem, palette: ThemeColors) {
  const action = String(item.action ?? "");
  const described = describeAction(action, palette);
  const known = described.verb !== action.replace(/\./g, " · ");
  return {
    label: known ? described.verb : item.summary || item.action || "",
    actor: companyActivityActor(item.actor),
    tone: described.tone,
    icon: iconForAction(action),
  };
}
