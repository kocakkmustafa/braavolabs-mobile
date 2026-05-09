/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        // Voids
        "void-deepest": "#050810",
        "void-base": "#0a0d14",
        "void-surface": "#0f1219",
        "void-elevated": "#1a1e28",

        // Cobalt (logo rim light)
        "cobalt-glow": "#1a3aff",
        "cobalt-deep": "#0033cc",
        "cobalt-shadow": "#001a66",

        // Cyan
        "cyan-bright": "#00d1ff",
        "cyan-light": "#a4e6ff",

        // Purple
        "purple-bright": "#6d11ad",
        "purple-light": "#e0b6ff",

        // Steel (hammered metal)
        "steel-highlight": "#c8ced6",
        "steel-mid": "#6b7280",
        "steel-shadow": "#2d3340",

        // Text
        "text-primary": "#e1e2eb",
        "text-secondary": "#bbc9cf",
        "text-muted": "#859399",
        "text-faint": "#3c494e",

        // Semantic
        success: "#34d399",
        warning: "#fbbf24",
        danger: "#f87171",
        info: "#a4e6ff",

        // Status
        "status-running": "#00d1ff",
        "status-completed": "#34d399",
        "status-paused": "#fbbf24",
        "status-failed": "#f87171",
        "status-cancelled": "#c084fc",

        // Legacy aliases (kept while screens migrate)
        background: "#0a0d14",
        surface: "#0f1219",
        "on-surface": "#e1e2eb",
        "on-surface-variant": "#bbc9cf",
        primary: "#a4e6ff",
        "primary-container": "#00d1ff",
        secondary: "#e0b6ff",
        "secondary-container": "#6d11ad",
        outline: "#859399",
        "outline-variant": "#3c494e",
        error: "#f87171",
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
        xl: "1rem",
        "2xl": "1.25rem",
      },
    },
  },
  plugins: [],
};
