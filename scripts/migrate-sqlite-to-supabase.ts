/**
 * ONE-TIME move of the old local SQLite data (prisma/dev.db) and uploaded files (storage/uploads)
 * into Supabase (PostgreSQL + Storage).
 *
 *   npm run supabase:migrate-data -- --dry-run          # read + convert only, show counts
 *   npm run supabase:migrate-data -- --yes              # do it
 *   options: --sqlite <file> (default prisma/dev.db)   --uploads <dir> (default storage/uploads)
 *
 * Rules:
 *  - The target database must have the schema applied (npm run supabase:setup) and must hold NO users
 *    and NO projects. Master lists that the seed already created there are replaced by the SQLite ones,
 *    so record ids (and audit references) stay exactly as they were.
 *  - Everything is written in one transaction: either all rows arrive or none do.
 *  - Row ids, password hashes, timestamps and audit entries are copied unchanged.
 *  - Files referenced by Document.storedPath are uploaded to the private bucket under the same key.
 *  - Row counts are compared afterwards, and a SYSTEM_DATA_MIGRATED audit entry is written.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Prisma, PrismaClient } from "@prisma/client";

type Row = Record<string, unknown>;
type Model = (typeof Prisma.dmmf.datamodel.models)[number];

const args = process.argv.slice(2);
const opt = (name: string, def: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

/** Models ordered so that every row's parents are inserted before it. */
export function insertOrder(models: readonly Model[]): Model[] {
  const deps = new Map(models.map((m) => [m.name, new Set(m.fields.filter((f) => f.relationFromFields?.length && f.type !== m.name).map((f) => f.type))]));
  const done: Model[] = [];
  const left = [...models];
  while (left.length) {
    const i = left.findIndex((m) => [...deps.get(m.name)!].every((d) => done.some((x) => x.name === d)));
    if (i < 0) throw new Error(`Circular relation between: ${left.map((m) => m.name).join(", ")}`);
    done.push(...left.splice(i, 1));
  }
  return done;
}

/** Convert one SQLite row to the values Prisma expects for PostgreSQL. */
export function convertRow(model: Model, row: Row): Row {
  const out: Row = {};
  for (const f of model.fields) {
    if (f.kind === "object" || !(f.name in row)) continue;
    const v = row[f.name];
    if (v === null || v === undefined) {
      out[f.name] = null;
      continue;
    }
    switch (f.type) {
      case "DateTime":
        // Prisma's SQLite driver stores epoch milliseconds; older rows may be ISO text.
        out[f.name] = new Date(typeof v === "number" || typeof v === "bigint" || /^\d+$/.test(String(v)) ? Number(v) : String(v));
        if (Number.isNaN((out[f.name] as Date).getTime())) throw new Error(`${model.name}.${f.name}: bad date ${String(v)}`);
        break;
      case "Boolean":
        out[f.name] = v === 1 || v === 1n || v === true || v === "1" || v === "true";
        break;
      case "Decimal":
        out[f.name] = new Prisma.Decimal(String(v)); // exact - never through a float
        break;
      case "Int":
        out[f.name] = Number(v);
        break;
      case "BigInt":
        out[f.name] = BigInt(v as number);
        break;
      case "Json":
        out[f.name] = typeof v === "string" ? JSON.parse(v) : v;
        break;
      default:
        out[f.name] = typeof v === "bigint" ? Number(v) : v;
    }
  }
  return out;
}

/** Rows of a self-related model (Payment.advanceId) ordered parents-first. */
function parentsFirst(model: Model, rows: Row[]): Row[] {
  const self = model.fields.find((f) => f.type === model.name && f.relationFromFields?.length);
  if (!self) return rows;
  const fk = self.relationFromFields![0];
  const placed = new Set<unknown>();
  const out: Row[] = [];
  let pending = rows;
  while (pending.length) {
    const next = pending.filter((r) => r[fk] != null && !placed.has(r[fk]));
    const ready = pending.filter((r) => !next.includes(r));
    if (!ready.length) throw new Error(`${model.name}: rows refer to missing ${fk}`);
    ready.forEach((r) => (placed.add(r.id), out.push(r)));
    pending = next;
  }
  return out;
}

const delegate = (tx: Prisma.TransactionClient, model: string) => (tx as unknown as Record<string, { createMany: (a: { data: Row[] }) => Promise<{ count: number }>; count: () => Promise<number>; deleteMany: () => Promise<unknown> }>)[model[0].toLowerCase() + model.slice(1)];

export async function migrate(opts: { sqlite: string; uploads: string; dryRun: boolean; prisma: PrismaClient; upload?: (key: string, data: Buffer, mime: string) => Promise<void>; log?: (s: string) => void }) {
  const log = opts.log ?? console.log;
  if (!existsSync(opts.sqlite)) throw new Error(`SQLite file not found: ${opts.sqlite}`);
  const db = new DatabaseSync(opts.sqlite, { readOnly: true });
  const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Row[]).map((r) => String(r.name)));
  const models = insertOrder(Prisma.dmmf.datamodel.models);

  const data = new Map<string, Row[]>();
  for (const m of models) {
    const rows = tables.has(m.name) ? (db.prepare(`SELECT * FROM "${m.name}"`).all() as Row[]) : [];
    data.set(m.name, parentsFirst(m, rows.map((r) => convertRow(m, r))));
  }
  db.close();
  log("Rows found in SQLite:");
  for (const m of models) if (data.get(m.name)!.length) log(`  ${m.name.padEnd(20)} ${data.get(m.name)!.length}`);

  const docs = data.get("Document")!;
  const files = docs.map((d) => ({ key: String(d.storedPath), mime: String(d.mimeType), abs: path.resolve(opts.uploads, String(d.storedPath)) }));
  const missing = files.filter((f) => !existsSync(f.abs));
  if (missing.length) throw new Error(`Missing uploaded files (${missing.length}), e.g. ${missing[0].abs}`);
  log(`Document files to upload: ${files.length}`);

  const prisma = opts.prisma;
  const users = await prisma.user.count();
  const projects = await prisma.project.count();
  if (users || projects) throw new Error(`Target database is not empty (${users} users, ${projects} projects). This one-time move only runs into a fresh database.`);
  if (opts.dryRun) {
    log("Dry run - nothing written.");
    return { written: false };
  }

  // Files first: an orphan file is harmless, a Document row without its file is not.
  if (files.length && !opts.upload) throw new Error("Documents exist but no storage upload function was given");
  for (const f of files) await opts.upload!(f.key, readFileSync(f.abs), f.mime);
  if (files.length) log(`Uploaded ${files.length} files.`);

  await prisma.$transaction(
    async (tx) => {
      // Replace seeded master lists (children first) so the SQLite ids are kept.
      for (const m of [...models].reverse()) await delegate(tx, m.name).deleteMany();
      for (const m of models) {
        const rows = data.get(m.name)!;
        for (let i = 0; i < rows.length; i += 500) await delegate(tx, m.name).createMany({ data: rows.slice(i, i + 500) });
      }
      const bad: string[] = [];
      for (const m of models) {
        const n = await delegate(tx, m.name).count();
        if (n !== data.get(m.name)!.length) bad.push(`${m.name}: expected ${data.get(m.name)!.length}, got ${n}`);
      }
      if (bad.length) throw new Error(`Row counts do not match - rolled back:\n  ${bad.join("\n  ")}`);
      await tx.auditLog.create({
        data: {
          action: "SYSTEM_DATA_MIGRATED",
          entityType: "SYSTEM",
          entityId: "migration",
          after: JSON.stringify({ from: "sqlite", counts: Object.fromEntries(models.map((m) => [m.name, data.get(m.name)!.length])), files: files.length }),
        },
      });
    },
    { timeout: 300_000, maxWait: 30_000 },
  );
  log("All rows copied and counts verified.");
  return { written: true };
}

async function main() {
  const dryRun = args.includes("--dry-run");
  if (!dryRun && !args.includes("--yes")) throw new Error("Add --dry-run to preview or --yes to run the move.");
  const direct = process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!direct || !/^postgres(ql)?:\/\//.test(direct)) throw new Error("DIRECT_URL (or DATABASE_URL) must be the Supabase postgresql:// connection string");
  const prisma = new PrismaClient({ datasourceUrl: direct });
  try {
    const { putFile, storageKind } = await import("../src/lib/storage");
    await migrate({
      sqlite: path.resolve(opt("--sqlite", "prisma/dev.db")),
      uploads: path.resolve(opt("--uploads", process.env.STORAGE_DIR || "storage/uploads")),
      dryRun,
      prisma,
      upload: async (key, buf, mime) => {
        if (storageKind() === "local") throw new Error("Supabase Storage keys are not set - files would stay local");
        await putFile(key, buf, mime);
      },
    });
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/migrate-sqlite-to-supabase.ts")) {
  main().catch((e) => {
    console.error("FAILED:", e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
