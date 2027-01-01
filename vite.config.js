import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(({ mode }) => {
  const { FOODBOX_API_TARGET: target = "http://127.0.0.1:4000" } = loadEnv(mode, __dirname, "FOODBOX_");
  return {
    plugins: [react(), tailwindcss()],
    server: { proxy: { "/api": target } },
    preview: { proxy: { "/api": target } },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
  };
});
