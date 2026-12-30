import type { Config } from "tailwindcss";

export default {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: { 50: "#eef4ff", 100: "#dbe7fe", 500: "#3b6fe0", 600: "#2856c4", 700: "#1f449c", 900: "#14284f" },
      },
    },
  },
  plugins: [],
} satisfies Config;
