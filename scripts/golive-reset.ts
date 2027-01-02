/**
 * Clear all test/sample data before go-live.
 *
 *   npm run golive:reset -- --yes [--keep admin@example.com] [--masters]
 *
 * Deletes: projects, PIs, POs, invoices, approvals, payments/advances, documents (and their files),
 *          email links, AI extractions, stores, the audit log, and every user except --keep.
 * Keeps:   categories + subcategories, project formats and settings (unless --masters is given).
 *
 * Safety: refuses to run without --yes. Take a backup in Supabase first (Database -> Backups on the
 * Pro plan, or pg_dump with DIRECT_URL). Document files are deleted from the Supabase bucket; with
 * local storage (development only) the folder is moved aside to storage/backup-<time>/ instead.
 */
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { removeFiles, storageKind } from "../src/lib/storage";

const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const value = (f: string) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main() {
  if (!flag("--yes")) {
    console.log("This permanently clears all portal data except master lists. Re-run with --yes to confirm.");
    process.exit(1);
  }
  const keep = value("--keep")?.toLowerCase();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  console.log("Make sure a database backup was taken in Supabase before running this.");

  // One long transaction: use the session connection (DIRECT_URL), not the transaction pooler.
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL });
  try {
    if (keep && !(await prisma.user.findUnique({ where: { email: keep } }))) throw new Error(`--keep user ${keep} does not exist`);
    const docs = await prisma.document.findMany({ select: { storedPath: true } });

    const counts = await prisma.$transaction(async (tx) => {
      const c: Record<string, number> = {};
      const del = async (name: string, fn: () => Promise<{ count: number }>) => (c[name] = (await fn()).count);
      await del("AI extractions", () => tx.aiExtraction.deleteMany());
      await del("approvals", () => tx.approval.deleteMany());
      await del("advance adjustments", () => tx.payment.deleteMany({ where: { advanceId: { not: null } } }));
      await del("payments and advances", () => tx.payment.deleteMany());
      await del("invoice-PO links", () => tx.invoicePoMapping.deleteMany());
      await del("documents", () => tx.document.deleteMany());
      await del("email links", () => tx.emailCommunication.deleteMany());
      await del("invoices", () => tx.taxInvoice.deleteMany());
      await del("POs", () => tx.purchaseOrder.deleteMany());
      await del("PIs", () => tx.purchaseIndent.deleteMany());
      await del("project categories", () => tx.projectCategory.deleteMany());
      await del("projects", () => tx.project.deleteMany());
      await del("stores", () => tx.store.deleteMany());
      await del("audit log entries", () => tx.auditLog.deleteMany());
      await del("users", () => tx.user.deleteMany(keep ? { where: { email: { not: keep } } } : undefined));
      if (flag("--masters")) {
        await del("subcategories", () => tx.subcategory.deleteMany());
        await del("categories", () => tx.category.deleteMany());
        await del("formats", () => tx.projectFormat.deleteMany());
      }
      const keeper = keep ? await tx.user.findUnique({ where: { email: keep } }) : null;
      await tx.auditLog.create({
        data: { userId: keeper?.id ?? null, action: "SYSTEM_GOLIVE_RESET", entityType: "SYSTEM", entityId: "golive", after: JSON.stringify({ deleted: c, keptUser: keep ?? null }) },
      });
      return c;
    });

    if (storageKind() !== "local") {
      await removeFiles(docs.map((d) => d.storedPath));
      if (docs.length) console.log(`Deleted ${docs.length} document files from Supabase Storage.`);
    }
    // Local development storage: move (not delete) the folder aside.
    const root = path.resolve(process.env.STORAGE_DIR ?? "./storage/uploads");
    if (storageKind() === "local" && fs.existsSync(root) && docs.length) {
      const aside = path.join(path.dirname(root), `backup-${stamp}`);
      fs.renameSync(root, aside);
      fs.mkdirSync(root, { recursive: true });
      console.log(`Uploaded files moved to ${aside}`);
    }

    console.log("Cleared:");
    for (const [k, v] of Object.entries(counts)) console.log(`  ${k.padEnd(24)} ${v}`);
    console.log(`Kept: categories (${await prisma.category.count()}), subcategories (${await prisma.subcategory.count()}), formats (${await prisma.projectFormat.count()}), users (${await prisma.user.count()})`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
