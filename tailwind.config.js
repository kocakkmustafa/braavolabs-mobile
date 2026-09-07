// Static NativeWind fallbacks; rendered UI resolves mode via useTheme.
const { dark: p } = require("./lib/palette-primitives.json");
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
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
        success: p.accent,
        warning: p.warm,
        danger: p.danger,
        info: p.accent,

        // Status
        "status-running": p.warm,
        "status-completed": p.accent,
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
        display: ["SpaceGrotesk_700Bold"],
        "display-medium": ["SpaceGrotesk_500Medium"],
        sans: ["Inter_400Regular"],
        medium: ["Inter_500Medium"],
        semibold: ["Inter_600SemiBold"],
        bold: ["Inter_700Bold"],
        mono: ["JetBrainsMono_400Regular"],
      },
      borderRadius: {
        lg: "1rem", // 16
        xl: "1.25rem", // 20 — workbench card radius
        "2xl": "1.25rem",
        "3xl": "1.5rem", // 24 — workbench hero radius
      },
    },
  },
  plugins: [],
};
