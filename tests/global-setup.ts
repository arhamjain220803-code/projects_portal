import { execSync } from "node:child_process";
import { rmSync } from "node:fs";

/** Create the schema in a fresh, empty temp SQLite file (see vitest.config.ts); delete it afterwards. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL!;
  execSync("npx prisma db push --skip-generate", { stdio: "pipe", env: { ...process.env, DATABASE_URL: url } });
  return () => {
    try {
      rmSync(url.replace(/^file:/, ""), { force: true });
    } catch {
      /* temp file - ignore */
    }
  };
}
