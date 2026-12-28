/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        // RGB triplet CSS variables so Tailwind opacity modifiers (/50, /60, /20)
        // work natively in BOTH Dark and Light modes.
        canvas: "rgb(var(--zf-canvas-rgb) / <alpha-value>)",
        sidebar: "rgb(var(--zf-sidebar-rgb) / <alpha-value>)",
        base: "rgb(var(--zf-base-rgb) / <alpha-value>)",
        card: "rgb(var(--zf-card-rgb) / <alpha-value>)",
        raised: "rgb(var(--zf-raised-rgb) / <alpha-value>)",
        line: "var(--zf-line)",
        "line-strong": "var(--zf-line-strong)",
        ink: "rgb(var(--zf-ink-rgb) / <alpha-value>)",
        "ink-2": "rgb(var(--zf-ink-2-rgb) / <alpha-value>)",
        "ink-3": "rgb(var(--zf-ink-3-rgb) / <alpha-value>)",
        accent: {
          DEFAULT: "rgb(var(--zf-accent-rgb) / <alpha-value>)",
          hover: "rgb(var(--zf-accent-hover-rgb) / <alpha-value>)",
          ink: "rgb(var(--zf-accent-ink-rgb) / <alpha-value>)",
          fg: "rgb(var(--zf-accent-fg-rgb) / <alpha-value>)",
          muted: "var(--zf-accent-muted)",
          line: "var(--zf-accent-line)",
        },
        semantic: {
          warn: "rgb(var(--zf-warn-rgb) / <alpha-value>)",
          "warn-muted": "var(--zf-warn-muted)",
          danger: "rgb(var(--zf-danger-rgb) / <alpha-value>)",
          "danger-muted": "var(--zf-danger-muted)",
        },
      },
      boxShadow: {
        panel: "var(--zf-shadow-panel)",
        bar: "var(--zf-shadow-bar)",
        menu: "var(--zf-shadow-menu)",
        modal: "var(--zf-shadow-modal)",
        active: "var(--zf-active-inset)",
      },
      fontFamily: {
        sans: [
          "Inter",
          "Segoe UI",
          "-apple-system",
          "BlinkMacSystemFont",
          "Roboto",
          "sans-serif",
        ],
        mono: [
          "JetBrains Mono",
          "Cascadia Code",
          "Consolas",
          "monospace",
        ],
      },
    },
  },
  plugins: [],
};
