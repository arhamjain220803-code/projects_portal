import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests never touch Supabase: each run starts a throw-away embedded PostgreSQL (tests/global-setup.ts)
// on a random local port and applies the real migrations. Set TEST_DATABASE_URL to use another
// empty PostgreSQL database instead (e.g. in CI).
const port = 54000 + Math.floor(Math.random() * 900);
process.env.TEST_PG_PORT ??= String(port);
process.env.TEST_PG_DIR ??= path.join(os.tmpdir(), `capex-portal-test-pg-${process.pid}-${Date.now()}`);
const url = process.env.TEST_DATABASE_URL || `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_PG_PORT}/capex_test`;
process.env.TEST_DB_URL_RESOLVED = url;

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["./tests/global-setup.ts"],
    env: {
      DATABASE_URL: url,
      DIRECT_URL: url,
      AUTH_SECRET: "test-secret-test-secret-test-secret-123",
      AI_PROVIDER: "none",
      SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      STORAGE_DIR: path.join(os.tmpdir(), "capex-portal-test-uploads"),
    },
    fileParallelism: false, // integration tests share one database
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
