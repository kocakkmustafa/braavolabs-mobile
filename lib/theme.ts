/**
 * Design tokens — direct port of design/braavo-app/project/styles/braavo.css
 * (the Claude Design handoff bundle). Kept in lockstep with
 * tailwind.config.js. Update both when the brand evolves.
 */
export const colors = {
  // Voids
  voidDeepest: "#050810",
  voidBase: "#0a0d14",
  voidSurface: "#0f1219",
  voidElevated: "#1a1e28",

  // Cobalt — the logo's rim light
  cobaltGlow: "#1a3aff",
  cobaltDeep: "#0033cc",
  cobaltShadow: "#001a66",

  // Cyan
  cyanBright: "#00d1ff",
  cyanLight: "#a4e6ff",

  // Purple
  purpleBright: "#6d11ad",
  purpleLight: "#e0b6ff",

  // Steel — for hammered-metal accents
  steelHighlight: "#c8ced6",
  steelMid: "#6b7280",
  steelShadow: "#2d3340",

  // Text
  textPrimary: "#e1e2eb",
  textSecondary: "#bbc9cf",
  textMuted: "#859399",
  textFaint: "#3c494e",

  // Semantic
  success: "#34d399",
  warning: "#fbbf24",
  danger: "#f87171",
  info: "#a4e6ff",

  // Run / status states
  statusRunning: "#00d1ff",
  statusCompleted: "#34d399",
  statusPaused: "#fbbf24",
  statusFailed: "#f87171",
  statusCancelled: "#c084fc",

  // Glass primitives
  glassBg: "rgba(15,18,25,0.6)",
  glassBorder: "rgba(255,255,255,0.05)",
  glassBorderHover: "rgba(0,209,255,0.15)",

  // Legacy aliases — kept so existing screens still type-check while
  // we migrate. New code should use the names above.
  background: "#0a0d14",
  surface: "#0f1219",
  surfaceLowest: "#070a10",
  surfaceLow: "#131720",
  surfaceContainer: "#1a1e28",
  surfaceHigh: "#222732",
  surfaceHighest: "#2c313c",
  surfaceVariant: "#32353c",
  onSurface: "#e1e2eb",
  onSurfaceVariant: "#bbc9cf",
  outline: "#859399",
  outlineVariant: "#3c494e",
  faint: "#3c494e",
  primary: "#a4e6ff",
  primaryContainer: "#00d1ff",
  primaryDim: "#4cd6ff",
  secondary: "#e0b6ff",
  secondaryContainer: "#6d11ad",
  brandCyan: "#00d1ff",
  brandPurple: "#6d11ad",
  successDim: "#10b981",
  warningDim: "#f59e0b",
  errorDim: "#ef4444",
  error: "#f87171",
  statusPending: "#859399",
  statusWaiting: "#fbbf24",
} as const;

export const gradients = {
  /** Primary brand gradient — cyan → cobalt → purple (3-stop, 135deg). */
  brand: ["#00d1ff", "#4060ff", "#6d11ad"] as const,
  /** Tab active fill (low-opacity). */
  tabActive: ["rgba(0,209,255,0.18)", "rgba(109,17,173,0.18)"] as const,
  /** Headline text gradient. */
  text: ["#00d1ff", "#a4e6ff", "#e0b6ff"] as const,
  /** Sidebar / dark surfaces. */
  dark: ["#080a12", "#0c0e18"] as const,
  /** Card hover sheen. */
  cardSheen: ["rgba(0,209,255,0.5)", "rgba(109,17,173,0.5)"] as const,
};

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
};

/**
 * Status colour map for company / run states. Mirrors the STATUS_TONE
 * dict in components/braavo-components.jsx from the design bundle.
 */
export const statusStyles: Record<string, { dot: string; text: string }> = {
  // run / pipeline
  RUNNING: { dot: "#00d1ff", text: "#a4e6ff" },
  COMPLETED: { dot: "#34d399", text: "#34d399" },
  PAUSED: { dot: "#fbbf24", text: "#fbbf24" },
  FAILED: { dot: "#f87171", text: "#f87171" },
  CANCELLED: { dot: "#c084fc", text: "#c084fc" },
  PENDING: { dot: "#fbbf24", text: "#fbbf24" },

  // company
  ACTIVE: { dot: "#00d1ff", text: "#a4e6ff" },
  DRAFT: { dot: "#859399", text: "#bbc9cf" },
  ARCHIVED: { dot: "#3c494e", text: "#859399" },

  // approval
  APPROVED: { dot: "#34d399", text: "#34d399" },
  REJECTED: { dot: "#f87171", text: "#f87171" },

  // risk
  HIGH: { dot: "#f87171", text: "#f87171" },
  MEDIUM: { dot: "#fbbf24", text: "#fbbf24" },
  LOW: { dot: "#a4e6ff", text: "#a4e6ff" },
};

/**
 * Action-log accent colours — matches the ACTIVITY palette in
 * screens/main.jsx.
 */
export const actionColors: Record<string, string> = {
  "auth.register": "#a4e6ff",
  "auth.login": "#bbc9cf",
  "auth.google_register": "#a4e6ff",
  "auth.google_login": "#bbc9cf",
  "company.build": "#34d399",
  "company.build_start": "#60a5fa",
  "company.create": "#34d399",
  "run.start": "#00d1ff",
  "run.stop": "#f87171",
  "run.complete": "#34d399",
  "run.fail": "#f87171",
  "draft.create": "#c084fc",
  "draft.publish": "#34d399",
  "billing.checkout_started": "#fbbf24",
  "integration.save": "#a855f7",
  "approval.decide": "#fbbf24",
  "approval.requested": "#fbbf24",
  "governance.cost_anomaly": "#f87171",
  "governance.loop_detected": "#fbbf24",
  "governance.brand_violation": "#a4e6ff",
};

/** Human-readable label for action codes (used in ActivityRow). */
export function describeAction(action: string): { verb: string; tone: string } {
  const map: Record<string, { verb: string; tone: string }> = {
    "run.complete": { verb: "Completed", tone: "#34d399" },
    "run.start": { verb: "Started", tone: "#00d1ff" },
    "run.fail": { verb: "Failed", tone: "#f87171" },
    "run.stop": { verb: "Stopped", tone: "#f87171" },
    "approval.requested": { verb: "Approval needed", tone: "#fbbf24" },
    "approval.decide": { verb: "Approved", tone: "#fbbf24" },
    "draft.create": { verb: "Generated", tone: "#c084fc" },
    "draft.publish": { verb: "Published", tone: "#34d399" },
    "company.build": { verb: "Built", tone: "#34d399" },
    "company.create": { verb: "Created", tone: "#34d399" },
    "integration.save": { verb: "Connected", tone: "#a855f7" },
    "governance.cost_anomaly": { verb: "Risk caught", tone: "#f87171" },
  };
  return (
    map[action] ?? {
      verb: action.replace(/\./g, " · "),
      tone: actionColors[action] ?? "#859399",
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
