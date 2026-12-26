import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // With a shared real Postgres (TEST_DATABASE_URL), files must not truncate tables under each other.
    fileParallelism: !process.env.TEST_DATABASE_URL,
    testTimeout: 15_000,
  },
});
