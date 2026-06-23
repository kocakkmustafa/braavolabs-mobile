/**
 * Design tokens — THE FORGE system (source of truth).
 * Kept in lockstep with tailwind.config.js. Update both when the brand evolves.
 *
 * Palette: obsidian + brushed steel + electric arc-blue (the emblem's rim light)
 * + ember (energy / running) + molten (danger). No green — "ok/done" reads as
 * arc-blue, "running" pulses ember. Keys are preserved from the prior theme so
 * existing screens re-skin automatically; only the VALUES changed.
 */
import { t } from "./i18n";

export const colors = {
  // Void / surfaces
  voidDeepest: "#050609",
  voidBase: "#06070A", // --void
  voidSurface: "#0B0D12", // --obsidian
  voidElevated: "#14171F", // --gunmetal

  // Arc — the emblem's electric-blue rim light (primary accent)
  cobaltGlow: "#3B82F6", // --arc
  cobaltDeep: "#2563EB",
  cobaltShadow: "#1E3A8A",

  // Arc-bright / plasma (replaces the old cyan)
  cyanBright: "#60A5FA", // --arc-bright
  cyanLight: "#7DD3FC", // --plasma

  // Ember / molten (replaces the old purple) — energy + danger
  purpleBright: "#FF7A1A", // --ember
  purpleLight: "#FFB07A",

  // Steel — hammered-metal accents
  steelHighlight: "#3A4150", // --steel-hi
  steelMid: "#8A93A4", // raised from #5B6473 (3.37:1 FAIL) — used as dim text in ai-data/ReportOutput (ref: F-09)
  steelShadow: "#232833", // --steel

  // Text
  textPrimary: "#E8EBF0", // --text-hi
  textSecondary: "#9AA3B2", // --text-mid
  textMuted: "#9AA3B2",
  // WCAG AA: raised from #5B6473 (3.37:1 on void — FAIL) to #8A93A4
  // (6.51:1 on void, 5.79:1 on surfaceContainer, 5.33:1 on gunmetal —
  // all >= 4.5:1). Still visibly dimmer than textSecondary so the
  // "faint" hierarchy is preserved. (ref: F-09)
  textFaint: "#8A93A4", // --text-dim (AA-compliant)

  // Semantic (FORGE: ok = arc, energy = ember, danger = molten)
  // `success` is used only as TEXT/ICON colour on dark surfaces (runs
  // toast, MetricCard value, StepRow status — never as a white-text fill),
  // so it needs the LIGHT arc tone for WCAG AA on dark: #60A5FA → ~7.5:1
  // on void (AA pass). White-on-fill contrast is handled separately by
  // gradients.buttonPrimary for CTAs. (ref: F-10)
  success: "#60A5FA",
  warning: "#FF7A1A",
  danger: "#FF4D4D",
  info: "#60A5FA",

  // Run / status states
  statusRunning: "#FF7A1A", // ember — running pulses ember
  statusCompleted: "#3B82F6", // arc
  statusPaused: "#3A4150", // steel-hi (idle)
  statusFailed: "#FF4D4D", // molten
  statusCancelled: "#8A93A4", // text-dim, AA-compliant (ref: F-09)

  // Steel-card primitives (replaces the old glass tokens)
  glassBg: "rgba(20,23,31,0.72)", // gunmetal, translucent
  glassBorder: "#232833", // steel
  glassBorderHover: "#3A4150", // steel-hi

  // Legacy aliases — kept so existing screens still type-check.
  background: "#06070A", // void
  surface: "#0B0D12", // obsidian
  surfaceLowest: "#050609",
  surfaceLow: "#0F1219",
  surfaceContainer: "#14171F", // gunmetal
  surfaceHigh: "#1B1F29", // metal gradient start
  surfaceHighest: "#232833", // steel
  surfaceVariant: "#232833",
  onSurface: "#E8EBF0",
  onSurfaceVariant: "#9AA3B2",
  outline: "#8A93A4",
  outlineVariant: "#232833",
  faint: "#8A93A4", // AA-compliant dim text (ref: F-09)
  primary: "#60A5FA", // arc-bright (accent)
  primaryContainer: "#3B82F6", // arc
  primaryDim: "#2563EB",
  secondary: "#7DD3FC", // plasma
  secondaryContainer: "#2563EB",
  brandCyan: "#3B82F6",
  brandPurple: "#2563EB",
  successDim: "#2563EB",
  warningDim: "#FF7A1A",
  errorDim: "#FF4D4D",
  error: "#FF4D4D",
  statusPending: "#9AA3B2",
  statusWaiting: "#FF7A1A",
} as const;

export const gradients = {
  /** Primary brand gradient — arc-bright → arc → deep-arc (135deg).
   *  Used for DECORATIVE surfaces (logos, headers, segmented tabs, row
   *  accents) where it is NOT a background for body text. */
  brand: ["#60A5FA", "#3B82F6", "#2563EB"] as const,
  /** Primary CTA button fill — a deeper slice of the same arc-blue family
   *  (cobaltDeep → #1D4ED8 → cobaltShadow). White label stays >= 5.1:1 at
   *  every stop (WCAG AA at any size), unlike the lighter `brand` gradient
   *  whose top stop #60A5FA is only 2.54:1 with white text. (ref: F-10) */
  buttonPrimary: ["#2563EB", "#1D4ED8", "#1E3A8A"] as const,
  /** Tab active fill (low-opacity arc). */
  tabActive: ["rgba(59,130,246,0.18)", "rgba(37,99,235,0.10)"] as const,
  /** Headline text gradient — steel-white → plasma → arc. */
  text: ["#E8EBF0", "#7DD3FC", "#3B82F6"] as const,
  /** Dark surfaces / metal. */
  dark: ["#0B0D12", "#06070A"] as const,
  /** Card hover sheen — plasma → transparent. */
  cardSheen: ["rgba(125,211,252,0.35)", "rgba(59,130,246,0.0)"] as const,
  /** Brushed-metal card fill (135deg). */
  metal: ["#1B1F29", "#0E1117"] as const,
};

export const radii = {
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  pill: 999,
};

/**
 * Status colour map for company / run states (THE FORGE).
 */
export const statusStyles: Record<string, { dot: string; text: string }> = {
  // run / pipeline
  RUNNING: { dot: "#FF7A1A", text: "#FFB07A" }, // ember
  COMPLETED: { dot: "#3B82F6", text: "#60A5FA" }, // arc
  PAUSED: { dot: "#3A4150", text: "#9AA3B2" }, // steel idle
  FAILED: { dot: "#FF4D4D", text: "#FF8A8A" }, // molten
  CANCELLED: { dot: "#8A93A4", text: "#8A93A4" }, // raised to AA-compliant text-dim (ref: F-09)
  PENDING: { dot: "#FF7A1A", text: "#FFB07A" },

  // company
  ACTIVE: { dot: "#3B82F6", text: "#60A5FA" }, // arc (enabled)
  DRAFT: { dot: "#8A93A4", text: "#9AA3B2" }, // dot raised to >=3:1 graphical contrast (ref: F-09)
  ARCHIVED: { dot: "#232833", text: "#8A93A4" }, // text raised to AA-compliant text-dim (ref: F-09)

  // approval
  APPROVED: { dot: "#3B82F6", text: "#60A5FA" },
  REJECTED: { dot: "#FF4D4D", text: "#FF8A8A" },

  // risk
  HIGH: { dot: "#FF4D4D", text: "#FF8A8A" },
  MEDIUM: { dot: "#FF7A1A", text: "#FFB07A" },
  LOW: { dot: "#60A5FA", text: "#60A5FA" },
};

/**
 * Action-log accent colours — THE FORGE palette.
 */
export const actionColors: Record<string, string> = {
  "auth.register": "#60A5FA",
  "auth.login": "#9AA3B2",
  "auth.google_register": "#60A5FA",
  "auth.google_login": "#9AA3B2",
  "company.build": "#3B82F6",
  "company.build_start": "#60A5FA",
  "company.create": "#3B82F6",
  "run.start": "#3B82F6",
  "run.stop": "#FF4D4D",
  "run.complete": "#3B82F6",
  "run.fail": "#FF4D4D",
  "draft.create": "#7DD3FC",
  "draft.publish": "#3B82F6",
  "billing.checkout_started": "#FF7A1A",
  "integration.save": "#7DD3FC",
  "approval.decide": "#FF7A1A",
  "approval.requested": "#FF7A1A",
  "governance.cost_anomaly": "#FF4D4D",
  "governance.loop_detected": "#FF7A1A",
  "governance.brand_violation": "#60A5FA",
};

/** Human-readable label for action codes (used in ActivityRow). */
export function describeAction(action: string): { verb: string; tone: string } {
  // Verbs are localized via t() (read at call time → follows the active
  // locale). Unmapped actions fall back to the raw dotted action string
  // below, which is unbounded backend data and stays as-is.
  // Keys MUST match the backend's actual audit-log action codes (verified
  // against /dashboard/activity): run.completed (NOT run.complete),
  // run.execute, run_step.complete, auth.login, company.list, etc.
  const map: Record<string, { verb: string; tone: string }> = {
    "run.completed": { verb: t("action.completed"), tone: "#3B82F6" },
    "run.execute": { verb: t("action.runStarted"), tone: "#3B82F6" },
    "run.start": { verb: t("action.started"), tone: "#3B82F6" },
    "run.fail": { verb: t("action.failed"), tone: "#FF4D4D" },
    "run.failed": { verb: t("action.failed"), tone: "#FF4D4D" },
    "run.stop": { verb: t("action.stopped"), tone: "#FF4D4D" },
    "run_step.complete": { verb: t("action.stepDone"), tone: "#3B82F6" },
    "auth.login": { verb: t("action.signedIn"), tone: "#8A93A4" }, // AA-compliant text-dim (ref: F-09)
    "auth.logout": { verb: t("action.signedOut"), tone: "#8A93A4" }, // AA-compliant text-dim (ref: F-09)
    "company.list": { verb: t("action.viewed"), tone: "#8A93A4" }, // AA-compliant text-dim (ref: F-09)
    "approval.requested": { verb: t("action.approvalNeeded"), tone: "#FF7A1A" },
    "approval.decide": { verb: t("action.approved"), tone: "#FF7A1A" },
    "draft.create": { verb: t("action.generated"), tone: "#7DD3FC" },
    "draft.publish": { verb: t("action.published"), tone: "#3B82F6" },
    "company.build": { verb: t("action.built"), tone: "#3B82F6" },
    "company.create": { verb: t("action.created"), tone: "#3B82F6" },
    "integration.save": { verb: t("action.connected"), tone: "#7DD3FC" },
    "governance.cost_anomaly": { verb: t("action.riskCaught"), tone: "#FF4D4D" },
  };
  return (
    map[action] ?? {
      verb: action.replace(/\./g, " · "),
      tone: actionColors[action] ?? "#9AA3B2",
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
