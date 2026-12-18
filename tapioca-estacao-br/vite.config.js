import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: ["index.html", "404.html"].map((entry) =>
        fileURLToPath(new URL(entry, import.meta.url)),
      ),
    },
  },
  base:
    process.env.WEBFORGE_BASE ||
    (process.env.GITHUB_PAGES === "true" ? "/projetos/" : "/"),
});
