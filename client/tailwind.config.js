// Gray is read from CSS variables so the UI mode can re-skin every panel at
// once. The classic values in index.css are Tailwind's own grays, so the
// classic UI renders exactly as before.
const GRAY_SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const gray = Object.fromEntries(
  GRAY_SHADES.map((shade) => [shade, `rgb(var(--gray-${shade}) / <alpha-value>)`])
);

export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        gray,
        brand: {
          50: "#fdf9ef",
          100: "#faf0d4",
          200: "#f5e0a8",
          300: "#eecb72",
          400: "#e6b33e",
          500: "#d4a843",
          600: "#b8872a",
          700: "#996824",
          800: "#7d5322",
          900: "#67451f",
          950: "#3a230e",
        },
        gold: {
          400: "#e6b33e",
          500: "#d4a843",
          600: "#b8872a",
        },
      },
      fontFamily: {
        display: ["'Instrument Serif'", "Georgia", "serif"],
        mono: ["'JetBrains Mono'", "'Cascadia Code'", "Consolas", "monospace"],
      },
    },
  },
  plugins: [require("@tailwindcss/typography")],
};
