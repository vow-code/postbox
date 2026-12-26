import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  define: { __APP_BUILD__: JSON.stringify("test") },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.tsx"],
    globalSetup: ["./test-server.ts"],
    environmentOptions: { jsdom: { url: "http://127.0.0.1:3517/" } },
  },
});
