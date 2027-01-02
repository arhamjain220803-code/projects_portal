import { execSync } from "node:child_process";
import { rmSync } from "node:fs";
import EmbeddedPostgres from "embedded-postgres";

/**
 * Start a throw-away PostgreSQL for the test run (unless TEST_DATABASE_URL points at one), apply the
 * real Prisma migrations, and remove everything afterwards.
 */
export default async function setup() {
  const url = process.env.TEST_DB_URL_RESOLVED!;
  let pg: EmbeddedPostgres | null = null;
  if (!process.env.TEST_DATABASE_URL) {
    pg = new EmbeddedPostgres({
      databaseDir: process.env.TEST_PG_DIR!,
      port: Number(process.env.TEST_PG_PORT),
      user: "postgres",
      password: "postgres",
      persistent: false,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
      onLog: () => undefined,
      onError: () => undefined,
    });
    await pg.initialise();
    await pg.start();
    await pg.createDatabase("capex_test");
  }
  execSync("npx prisma migrate deploy", { stdio: "pipe", env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url } });
  return async () => {
    if (pg) {
      await pg.stop();
      rmSync(process.env.TEST_PG_DIR!, { recursive: true, force: true });
    }
  };
}
