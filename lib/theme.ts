/** Compatibility exports for non-React helpers; UI subscribes through useTheme. */
import { t } from "./i18n";
import { actionColorsFor, getPalette, getGradients, getStatusStyles, getActionColors, type ThemeColors } from "./palette";
export type { ThemeColors, ThemeMode, AppearancePreference } from "./palette";

export const colors = getPalette("dark");
export const gradients = getGradients("dark");
export const statusStyles = getStatusStyles("dark");
export const actionColors = getActionColors("dark");
export const radii = { sm: 12, md: 16, lg: 20, xl: 24, pill: 999 };

/** Human-readable label for action codes (used in ActivityRow). */
export function describeAction(action: string, palette: ThemeColors = colors): { verb: string; tone: string } {
  // Verbs are localized via t() (read at call time → follows the active
  // locale). Unmapped actions fall back to the raw dotted action string
  // below, which is unbounded backend data and stays as-is.
  // Keys MUST match the backend's actual audit-log action codes (verified
  // against /dashboard/activity): run.completed (NOT run.complete),
  // run.execute, run_step.complete, auth.login, company.list, etc.
  const map: Record<string, { verb: string; tone: string }> = {
    "run.completed": { verb: t("action.completed"), tone: palette.primary },
    "run.execute": { verb: t("action.runStarted"), tone: palette.primary },
    "run.start": { verb: t("action.started"), tone: palette.primary },
    "run.fail": { verb: t("action.failed"), tone: palette.danger },
    "run.failed": { verb: t("action.failed"), tone: palette.danger },
    "run.stop": { verb: t("action.stopped"), tone: palette.danger },
    "run.steer": { verb: t("action.steerQueued"), tone: palette.textFaint },
    "run_step.complete": { verb: t("action.stepDone"), tone: palette.primary },
    "auth.login": { verb: t("action.signedIn"), tone: palette.textFaint }, // AA-compliant text-dim (ref: F-09)
    "auth.logout": { verb: t("action.signedOut"), tone: palette.textFaint }, // AA-compliant text-dim (ref: F-09)
    "company.list": { verb: t("action.viewed"), tone: palette.textFaint }, // AA-compliant text-dim (ref: F-09)
    "approval.requested": { verb: t("action.approvalNeeded"), tone: palette.warning },
    "approval.decide": { verb: t("action.approved"), tone: palette.warning },
    "draft.create": { verb: t("action.generated"), tone: palette.secondary },
    "draft.publish": { verb: t("action.published"), tone: palette.primary },
    "company.build": { verb: t("action.built"), tone: palette.primary },
    "company.create": { verb: t("action.created"), tone: palette.primary },
    "company.archive": { verb: t("status.archived"), tone: palette.textFaint },
    "integration.save": { verb: t("action.connected"), tone: palette.secondary },
    "governance.cost_anomaly": { verb: t("action.riskCaught"), tone: palette.danger },
  };
  return (
    map[action] ?? {
      verb: action.replace(/\./g, " · "),
      tone: actionColorsFor(palette)[action] ?? palette.textMuted,
    }
  );
}

/** Material Symbols icon for an action code. */
export function iconForAction(action: string): string {
  if (action.startsWith("run.")) return "play_arrow";
  if (action.startsWith("approval.")) return "verified_user";
  if (action.startsWith("draft.")) return "auto_awesome";
  if (action.startsWith("company.")) return "workspaces";
  if (action.startsWith("governance.")) return "shield";
  if (action.startsWith("integration.")) return "hub";
  if (action.startsWith("auth.")) return "login";
  return "circle";
}
