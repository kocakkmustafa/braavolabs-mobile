/** Pure, shared semantic palette for the approved quiet workbench. */
export type ThemeMode = "light" | "dark";
export type AppearancePreference = "system" | ThemeMode;

export function resolveAppearance(preference: AppearancePreference, system: ThemeMode | null | undefined): ThemeMode {
  return preference === "system" ? system ?? "dark" : preference;
}

import primitives from "./palette-primitives.json";

function makePalette(mode: ThemeMode) {
  const p = primitives[mode];
  return {
    voidDeepest: p.sidebar, voidBase: p.canvas, voidSurface: p.surface, voidElevated: p.surface,
    cobaltGlow: p.accent, cobaltDeep: p.accent, cobaltShadow: p.border,
    cyanBright: p.accent, cyanLight: p.accent, purpleBright: p.warm, purpleLight: p.warm,
    steelHighlight: p.border, steelMid: p.muted, steelShadow: p.border,
    textPrimary: p.ink, textSecondary: p.muted, textMuted: p.muted, textFaint: p.muted,
    success: p.accent, warning: p.warm, danger: p.danger, info: p.accent,
    statusRunning: p.warm, statusCompleted: p.accent, statusPaused: p.muted,
    statusFailed: p.danger, statusCancelled: p.muted,
    glassBg: p.surface, glassBorder: p.border, glassBorderHover: p.muted,
    background: p.canvas, surface: p.surface, surfaceLowest: p.sidebar, surfaceLow: p.sidebar,
    surfaceContainer: p.surface, surfaceHigh: p.selected, surfaceHighest: p.selected,
    surfaceVariant: p.selected, onSurface: p.ink, onSurfaceVariant: p.muted,
    outline: p.muted, outlineVariant: p.border, faint: p.muted,
    primary: p.accent, primaryContainer: p.button, primaryDim: p.accent,
    secondary: p.warm, secondaryContainer: p.selected, brandCyan: p.accent, brandPurple: p.warm,
    successDim: p.accent, warningDim: p.warm, errorDim: p.danger, error: p.danger,
    statusPending: p.muted, statusWaiting: p.warm,
    buttonPrimary: p.button, onPrimary: p.onButton, sidebar: p.sidebar, overlay: p.overlay, selected: p.selected,
  };
}

export type ThemeColors = ReturnType<typeof makePalette>;
const palettes = { light: makePalette("light"), dark: makePalette("dark") };
export const getPalette = (mode: ThemeMode): ThemeColors => palettes[mode];

export function getGradients(mode: ThemeMode) {
  const c = getPalette(mode);
  return {
    brand: [c.buttonPrimary, c.buttonPrimary, c.buttonPrimary] as const,
    buttonPrimary: [c.buttonPrimary, c.buttonPrimary, c.buttonPrimary] as const,
    tabActive: [c.selected, c.selected] as const,
    text: [c.textPrimary, c.textPrimary, c.textPrimary] as const,
    dark: [c.surface, c.background] as const,
    cardSheen: ["transparent", "transparent"] as const,
    metal: [c.surface, c.surface] as const,
  };
}

export function getStatusStyles(mode: ThemeMode): Record<string, { dot: string; text: string }> {
  const c = getPalette(mode);
  const pair = (color: string) => ({ dot: color, text: color });
  return {
    RUNNING: pair(c.warning), COMPLETED: pair(c.success), PAUSED: pair(c.textMuted),
    FAILED: pair(c.danger), CANCELLED: pair(c.textMuted), PENDING: pair(c.warning),
    ACTIVE: pair(c.success), DRAFT: pair(c.textMuted), ARCHIVED: pair(c.textMuted),
    APPROVED: pair(c.success), REJECTED: pair(c.danger), HIGH: pair(c.danger),
    MEDIUM: pair(c.warning), LOW: pair(c.info),
  };
}

export function getActionColors(mode: ThemeMode): Record<string, string> {
  return actionColorsFor(getPalette(mode));
}

export function actionColorsFor(c: ThemeColors): Record<string, string> {
  return {
    "auth.register": c.info, "auth.login": c.textMuted, "auth.google_register": c.info,
    "auth.google_login": c.textMuted, "company.build": c.primary, "company.build_start": c.info,
    "company.create": c.primary, "run.start": c.primary, "run.stop": c.danger,
    "run.complete": c.success, "run.fail": c.danger, "draft.create": c.secondary,
    "draft.publish": c.success, "billing.checkout_started": c.warning,
    "integration.save": c.secondary, "approval.decide": c.warning, "approval.requested": c.warning,
    "governance.cost_anomaly": c.danger, "governance.loop_detected": c.warning,
    "governance.brand_violation": c.info,
  };
}
