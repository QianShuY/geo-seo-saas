import type { Config } from "tailwindcss";

const withOpacity = (cssVar: string) => `rgb(var(${cssVar}) / <alpha-value>)`;

const config: Config = {
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        shell: withOpacity("--bg-shell-rgb"),
        canvas: withOpacity("--bg-canvas-rgb"),
        subtle: withOpacity("--bg-subtle-rgb"),
        elevated: withOpacity("--bg-elevated-rgb"),
        hairline: "var(--border-hairline)",
        "hairline-strong": "var(--border-strong)",
        ink: {
          DEFAULT: withOpacity("--text-primary-rgb"),
          muted: withOpacity("--text-muted-rgb"),
          subtle: withOpacity("--text-subtle-rgb"),
        },
        accent: {
          DEFAULT: withOpacity("--accent-rgb"),
          hover: withOpacity("--accent-hover-rgb"),
          soft: "var(--accent-soft)",
        },
        primary: {
          DEFAULT: withOpacity("--btn-primary-bg-rgb"),
          fg: withOpacity("--btn-primary-fg-rgb"),
          hover: withOpacity("--btn-primary-hover-rgb"),
        },
        positive: {
          DEFAULT: withOpacity("--positive-rgb"),
          soft: "var(--positive-soft)",
        },
        warn: {
          DEFAULT: withOpacity("--warn-rgb"),
          soft: "var(--warn-soft)",
        },
        danger: {
          DEFAULT: withOpacity("--danger-rgb"),
          soft: "var(--danger-soft)",
        },
      },
      fontFamily: {
        sans: ["'Inter'", "'Noto Sans SC'", "-apple-system", "BlinkMacSystemFont", "sans-serif"],
        mono: ["'JetBrains Mono'", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      boxShadow: {
        sheet: "var(--shadow-sheet)",
        soft: "var(--shadow-soft)",
        pop: "var(--shadow-pop)",
      },
      borderRadius: {
        sheet: "16px",
      },
    },
  },
  plugins: [],
};

export default config;
