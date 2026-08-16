import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#0d1117",
        panel: "#161b22",
        edge: "#232b36",
        muted: "#8b949e",
        good: "#3fb950",
        warn: "#d29922",
        bad: "#f85149",
        accent: "#58a6ff",
      },
    },
  },
  plugins: [],
};

export default config;
