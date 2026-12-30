/**
 * Switch the Prisma schema to PostgreSQL for a production build (Render).
 * Local development keeps SQLite (no install needed). Run this before `prisma generate`
 * on the build server only - it rewrites prisma/schema.prisma and prisma/migrations in place.
 *
 *   node scripts/use-postgres.mjs
 */
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const schemaPath = path.join(root, "prisma", "schema.prisma");
const schema = fs.readFileSync(schemaPath, "utf8");
if (!schema.includes('provider = "sqlite"')) {
  console.log("Schema is already PostgreSQL - nothing to do.");
  process.exit(0);
}
fs.writeFileSync(schemaPath, schema.replace('provider = "sqlite"', 'provider = "postgresql"'));

const sqliteMigrations = path.join(root, "prisma", "migrations");
const pgMigrations = path.join(root, "prisma", "migrations-postgres");
fs.rmSync(sqliteMigrations, { recursive: true, force: true });
fs.cpSync(pgMigrations, sqliteMigrations, { recursive: true });
console.log("Prisma schema switched to PostgreSQL (migrations from prisma/migrations-postgres).");
