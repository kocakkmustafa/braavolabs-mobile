// Static NativeWind fallbacks; rendered UI resolves mode via useTheme.
const { dark: p } = require("./lib/palette-primitives.json");
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      boxShadow: {
        card: "0 8px 24px rgba(0,0,0,0.28)",
        sheet: "0 -12px 40px rgba(0,0,0,0.38)",
      },
      colors: {
        "text-1": p.ink, "text-2": p.text2, "text-3": p.text3, "text-4": p.text4,
        working: p.working, approval: p.approval, queued: p.queued, done: p.done,
        "diff-add": p.diffAdd, "diff-del": p.diffDel, focus: p.focus,
        // ── BRAAVOLABS — semantic tokens (prefer these in new code) ──
        void: p.canvas,
        obsidian: p.surface,
        gunmetal: p.surface,
        steel: p.border,
        "steel-hi": p.border,
        arc: p.accent,
        "arc-bright": p.accent,
        plasma: p.accent,
        ember: p.warm,
        molten: p.danger,
        "text-hi": p.ink,
        "text-mid": p.muted,
        "text-dim": p.muted,

        // ── Prior keys, remapped to workbench values (screens re-skin automatically) ──
        // Voids / surfaces
        "void-deepest": p.sidebar,
        "void-base": p.canvas,
        "void-surface": p.surface,
        "void-elevated": p.surface,

        // Arc (was cobalt — the emblem rim light)
        "cobalt-glow": p.accent,
        "cobalt-deep": p.accent,
        "cobalt-shadow": p.border,

        // Arc-bright / plasma (was cyan)
        "cyan-bright": p.accent,
        "cyan-light": p.accent,

        // Ember / molten (was purple)
        "purple-bright": p.warm,
        "purple-light": p.warm,

        // Steel (hammered metal)
        "steel-highlight": p.border,
        "steel-mid": p.muted,
        "steel-shadow": p.border,

        // Text
        "text-primary": p.ink,
        "text-secondary": p.muted,
        "text-muted": p.muted,
        "text-faint": p.muted,

        // Semantic (workbench: ok = arc, energy = ember, danger = molten)
        success: p.done,
        warning: p.working,
        danger: p.danger,
        info: p.muted,

        // Status
        "status-running": p.working,
        "status-completed": p.done,
        "status-paused": p.border,
        "status-failed": p.danger,
        "status-cancelled": p.muted,

        // Legacy aliases (kept while screens migrate)
        background: p.canvas,
        surface: p.surface,
        "on-surface": p.ink,
        "on-surface-variant": p.muted,
        primary: p.accent,
        "primary-container": p.button,
        secondary: p.accent,
        "secondary-container": p.accent,
        outline: p.muted,
        "outline-variant": p.border,
        error: p.danger,
      },
      fontFamily: {
        display: ["Geist_600SemiBold"],
        "display-medium": ["Geist_500Medium"],
        sans: ["Geist_400Regular"],
        medium: ["Geist_500Medium"],
        semibold: ["Geist_600SemiBold"],
        bold: ["Geist_600SemiBold"],
        mono: ["GeistMono_400Regular"],
      },
      borderRadius: {
        lg: "0.75rem", // 12 — mobile button/input
        xl: "1rem", // 16 — card
        "2xl": "1rem",
        "3xl": "1.5rem", // 24 — hero
      },
    },
  },
  plugins: [],
};
