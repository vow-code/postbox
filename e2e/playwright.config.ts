import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 4321);
const CI = Boolean(process.env.CI);

/**
 * Browser tests against the real server (built web app included), with an
 * in-memory database, so every run starts empty. Build first: `npm run build`.
 */
export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  workers: CI ? 2 : 3,
  retries: CI ? 1 : 0,
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Lets a machine without Playwright's own download point at a local Chromium.
    launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /phone\.spec/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /phone\.spec/ },
  ],
  webServer: {
    command: "node ../apps/server/dist/index.js",
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !CI,
    timeout: 60_000,
    env: {
      NODE_ENV: "development",
      PORT: String(PORT),
      APP_URL: `http://localhost:${PORT}`,
      JWT_SECRET: "e2e-secret-0123456789abcdef",
      PGLITE_DIR: "memory://",
      // Every test signs several people up from one address.
      CODE_REQUESTS_PER_IP: "100000",
    },
  },
});
