import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Each run uses a brand-new SQLite file in the OS temp folder, so tests never touch
// (or need to reset) the development database.
const testDb = path.join(os.tmpdir(), `capex-portal-test-${process.pid}-${Date.now()}.db`).replace(/\\/g, "/");
process.env.TEST_DATABASE_URL = `file:${testDb}`;

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["./tests/global-setup.ts"],
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      AUTH_SECRET: "test-secret-test-secret-test-secret-123",
      AI_PROVIDER: "none",
      STORAGE_DIR: path.join(os.tmpdir(), "capex-portal-test-uploads"),
    },
    fileParallelism: false, // integration tests share one SQLite file
    testTimeout: 30_000,
  },
});
