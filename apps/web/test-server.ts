import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Vitest global setup: starts the real API in its own Node process
 * (the browser-like test environment can't host it), and stops it after.
 */
export const TEST_PORT = 3517;
let child: ChildProcess | undefined;

export async function setup() {
  const serverDir = fileURLToPath(new URL("../server", import.meta.url));
  child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: serverDir,
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: String(TEST_PORT),
      HOST: "127.0.0.1",
      JWT_SECRET: "test-secret-at-least-16-chars",
      WEB_DIST: "/nonexistent",
      PGLITE_DIR: "memory://",
      DATABASE_URL: "",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${TEST_PORT}/api/health`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Test API server did not start");
}

export async function teardown() {
  child?.kill();
}
