/** The one-time SQLite -> PostgreSQL move, run into a separate fresh database on the test server. */
import { execSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { convertRow, insertOrder, migrate } from "../../scripts/migrate-sqlite-to-supabase";

const SOURCE = path.resolve("prisma/dev.db");
const url = process.env.DATABASE_URL!.replace(/\/[^/?]+(\?|$)/, "/capex_migrate$1");
let target: PrismaClient;
let dir: string;

describe("SQLite -> PostgreSQL data move", () => {
  it("orders models parents-first and converts SQLite values", () => {
    const models = insertOrder(Prisma.dmmf.datamodel.models);
    const at = (n: string) => models.findIndex((m) => m.name === n);
    expect(at("User")).toBeLessThan(at("Project"));
    expect(at("Project")).toBeLessThan(at("PurchaseIndent"));
    expect(at("PurchaseOrder")).toBeLessThan(at("Payment"));
    const user = models.find((m) => m.name === "User")!;
    const row = convertRow(user, { id: "u1", active: 1, mustChangePassword: 0, createdAt: 1798626795402, updatedAt: "1798626795402" });
    expect(row.active).toBe(true);
    expect(row.mustChangePassword).toBe(false);
    expect((row.createdAt as Date).toISOString()).toBe(new Date(1798626795402).toISOString());
    const inv = models.find((m) => m.name === "TaxInvoice")!;
    expect(String(convertRow(inv, { totalAmount: "228271.00" }).totalAmount)).toBe("228271");
  });

  describe.skipIf(!existsSync(SOURCE))("with the real local database file", () => {
    beforeAll(async () => {
      await prisma.$executeRawUnsafe("DROP DATABASE IF EXISTS capex_migrate");
      await prisma.$executeRawUnsafe("CREATE DATABASE capex_migrate");
      execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: "ignore" });
      execSync("npx tsx prisma/seed.ts", { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url, BOOTSTRAP_ADMIN_EMAIL: "" }, stdio: "ignore" });
      target = new PrismaClient({ datasourceUrl: url });
      dir = mkdtempSync(path.join(tmpdir(), "capex-mig-"));
      copyFileSync(SOURCE, path.join(dir, "dev.db")); // never touch the original
    }, 120_000);
    afterAll(async () => {
      await target?.$disconnect();
      await prisma.$executeRawUnsafe("DROP DATABASE IF EXISTS capex_migrate WITH (FORCE)");
      rmSync(dir, { recursive: true, force: true });
    });

    it("copies every row with ids, flags and dates intact, and refuses to run twice", async () => {
      const src = new DatabaseSync(path.join(dir, "dev.db"), { readOnly: true });
      const count = (t: string) => Number((src.prepare(`SELECT COUNT(*) n FROM "${t}"`).get() as { n: number }).n);
      const expected = { User: count("User"), Category: count("Category"), Subcategory: count("Subcategory"), AuditLog: count("AuditLog") };
      const someUser = src.prepare('SELECT * FROM "User" LIMIT 1').get() as Record<string, unknown> | undefined;
      src.close();

      await migrate({ sqlite: path.join(dir, "dev.db"), uploads: dir, dryRun: false, prisma: target, upload: async () => undefined, log: () => undefined });

      expect(await target.user.count()).toBe(expected.User);
      expect(await target.category.count()).toBe(expected.Category);
      expect(await target.subcategory.count()).toBe(expected.Subcategory);
      expect(await target.auditLog.count()).toBe(expected.AuditLog + 1); // + SYSTEM_DATA_MIGRATED
      if (someUser) {
        const u = await target.user.findUniqueOrThrow({ where: { id: String(someUser.id) } });
        expect(u.passwordHash).toBe(someUser.passwordHash);
        expect(u.active).toBe(someUser.active === 1);
        expect(u.createdAt.getTime()).toBe(Number(someUser.createdAt));
      }
      await expect(migrate({ sqlite: path.join(dir, "dev.db"), uploads: dir, dryRun: true, prisma: target, log: () => undefined })).rejects.toThrow(/not empty/);
    }, 60_000);
  });
});
