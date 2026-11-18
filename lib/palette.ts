/** Pure, shared semantic palette: Ilık Grafit (BRA-UI-04). No accent hue; colour only marks state. */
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
    textPrimary: p.ink, textSecondary: p.text2, textMuted: p.muted, textFaint: p.muted,
    success: p.done, warning: p.working, danger: p.danger, info: p.muted,
    statusRunning: p.working, statusCompleted: p.done, statusPaused: p.muted,
    statusFailed: p.danger, statusCancelled: p.muted,
    glassBg: p.surface, glassBorder: "transparent", glassBorderHover: "transparent",
    background: p.canvas, surface: p.surface, surfaceLowest: p.sidebar, surfaceLow: p.sidebar,
    surfaceContainer: p.surface, surfaceHigh: p.selected, surfaceHighest: p.selected,
    surfaceVariant: p.selected, onSurface: p.ink, onSurfaceVariant: p.muted,
    outline: p.muted, outlineVariant: p.border, faint: p.muted,
    primary: p.accent, primaryContainer: p.button, primaryDim: p.accent,
    secondary: p.warm, secondaryContainer: p.selected, brandCyan: p.accent, brandPurple: p.warm,
    successDim: p.done, warningDim: p.working, errorDim: p.danger, error: p.danger,
    statusPending: p.muted, statusWaiting: p.approval,
    buttonPrimary: p.button, onPrimary: p.onButton, sidebar: p.sidebar, overlay: p.overlay, selected: p.selected,
    // Ilık Grafit tokens (UI-04). dot* = exact spec hues for dots/icons; text uses the AA-safe keys above.
    text1: p.ink, text2: p.text2, text3: p.text3, text4: p.text4,
    working: p.working, approval: p.approval, errorTone: p.danger, done: p.done, queued: p.queued,
    dotWorking: p.dotWorking, dotApproval: p.dotApproval, dotError: p.dotError, dotDone: p.dotDone,
    diffAdd: p.diffAdd, diffDel: p.diffDel, focus: p.focus,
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
    FAILED: pair(c.danger), CANCELLED: pair(c.textMuted), PENDING: pair(c.working),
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
