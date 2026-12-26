import { execSync } from "node:child_process";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.API_URL ?? "http://localhost:3000";

function gitCommit() {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  plugins: [react()],
  // Render provides the commit as RENDER_GIT_COMMIT; locally we ask git.
  define: {
    __APP_BUILD__: JSON.stringify(process.env.APP_BUILD ?? process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? gitCommit()),
  },
  server: {
    port: 5173,
    proxy: {
      "/api": api,
      "/ws": { target: api.replace(/^http/, "ws"), ws: true },
    },
  },
});
