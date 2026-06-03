/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        // ── THE FORGE — semantic tokens (prefer these in new code) ──
        void: "#06070A",
        obsidian: "#0B0D12",
        gunmetal: "#14171F",
        steel: "#232833",
        "steel-hi": "#3A4150",
        arc: "#3B82F6",
        "arc-bright": "#60A5FA",
        plasma: "#7DD3FC",
        ember: "#FF7A1A",
        molten: "#FF4D4D",
        "text-hi": "#E8EBF0",
        "text-mid": "#9AA3B2",
        "text-dim": "#5B6473",

        // ── Prior keys, remapped to FORGE values (screens re-skin automatically) ──
        // Voids / surfaces
        "void-deepest": "#050609",
        "void-base": "#06070A",
        "void-surface": "#0B0D12",
        "void-elevated": "#14171F",

        // Arc (was cobalt — the emblem rim light)
        "cobalt-glow": "#3B82F6",
        "cobalt-deep": "#2563EB",
        "cobalt-shadow": "#1E3A8A",

        // Arc-bright / plasma (was cyan)
        "cyan-bright": "#60A5FA",
        "cyan-light": "#7DD3FC",

        // Ember / molten (was purple)
        "purple-bright": "#FF7A1A",
        "purple-light": "#FFB07A",

        // Steel (hammered metal)
        "steel-highlight": "#3A4150",
        "steel-mid": "#5B6473",
        "steel-shadow": "#232833",

        // Text
        "text-primary": "#E8EBF0",
        "text-secondary": "#9AA3B2",
        "text-muted": "#9AA3B2",
        "text-faint": "#5B6473",

        // Semantic (FORGE: ok = arc, energy = ember, danger = molten)
        success: "#3B82F6",
        warning: "#FF7A1A",
        danger: "#FF4D4D",
        info: "#60A5FA",

        // Status
        "status-running": "#FF7A1A",
        "status-completed": "#3B82F6",
        "status-paused": "#3A4150",
        "status-failed": "#FF4D4D",
        "status-cancelled": "#5B6473",

        // Legacy aliases (kept while screens migrate)
        background: "#06070A",
        surface: "#0B0D12",
        "on-surface": "#E8EBF0",
        "on-surface-variant": "#9AA3B2",
        primary: "#60A5FA",
        "primary-container": "#3B82F6",
        secondary: "#7DD3FC",
        "secondary-container": "#2563EB",
        outline: "#5B6473",
        "outline-variant": "#232833",
        error: "#FF4D4D",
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
        xl: "1.25rem", // 20 — FORGE card radius
        "2xl": "1.25rem",
        "3xl": "1.5rem", // 24 — FORGE hero radius
      },
    },
  },
  plugins: [],
};
