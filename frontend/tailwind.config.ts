import type { Config } from "tailwindcss";

import tokens from "../design/tokens.json";

// Цвета, радиусы и шрифт берутся из design/tokens.json — единственного источника значений макета.
const statusColors = Object.fromEntries(
  Object.entries(tokens.status).flatMap(([code, s]) => [
    [`status-${code.toLowerCase()}-bg`, s.bg],
    [`status-${code.toLowerCase()}-fg`, s.fg],
    ...(s.marker ? [[`status-${code.toLowerCase()}-marker`, s.marker]] : []),
  ]),
);

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ...tokens.color,
        ...statusColors,
        vehicle: tokens.vehicle.marker,
        success: "#1D6B3F",
        "success-tint": "#E3F4EA",
      },
      fontFamily: {
        sans: [`"${tokens.font.family}"`, "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
      },
      borderRadius: {
        card: `${tokens.radius.card}px`,
        button: `${tokens.radius.button}px`,
        input: `${tokens.radius.input}px`,
        chip: `${tokens.radius.chip}px`,
      },
      boxShadow: {
        pop: "0 8px 24px rgba(15, 27, 45, 0.12)",
        sheet: "0 -4px 20px rgba(15, 27, 45, 0.10)",
      },
    },
  },
  plugins: [],
} satisfies Config;
