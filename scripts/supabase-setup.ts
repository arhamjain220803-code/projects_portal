/**
 * Prepare and check the Supabase project used by the portal.
 *
 *   npm run supabase:setup
 *
 *  1. checks the required settings
 *  2. applies database migrations (prisma migrate deploy, through DIRECT_URL)
 *  3. loads the master lists if missing (prisma db seed; also creates a BOOTSTRAP_ADMIN_* user on an empty database)
 *  4. creates the private Storage bucket if missing
 *  5. checks row-level security on every table, an upload/download/delete round-trip, and that the
 *     bucket is NOT publicly readable
 *
 * Storage works with either the Supabase S3 keys or the service_role key (see src/lib/storage.ts).
 * Safe to run repeatedly.
 */
import { execSync } from "node:child_process";
import { CreateBucketCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { bucketName, getFile, putFile, removeFiles, s3, storageKind } from "../src/lib/storage";

const env = (k: string) => process.env[k]?.trim() || "";
const ALLOWED_MIME = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "message/rfc822",
  "application/vnd.ms-outlook",
  "text/csv",
  "text/plain",
];

export function requireSettings() {
  const missing = ["DATABASE_URL", "DIRECT_URL", "SUPABASE_URL"].filter((k) => !env(k));
  if (!(env("SUPABASE_S3_ACCESS_KEY_ID") && env("SUPABASE_S3_SECRET_ACCESS_KEY")) && !env("SUPABASE_SERVICE_ROLE_KEY")) {
    missing.push("SUPABASE_S3_ACCESS_KEY_ID + SUPABASE_S3_SECRET_ACCESS_KEY (or SUPABASE_SERVICE_ROLE_KEY)");
  }
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")} (see .env.example / docs/GO-LIVE.md)`);
  for (const k of ["DATABASE_URL", "DIRECT_URL"]) if (!/^postgres(ql)?:\/\//.test(env(k))) throw new Error(`${k} must be a postgresql:// connection string`);
  if (/:6543\//.test(env("DATABASE_URL")) && !/pgbouncer=true/.test(env("DATABASE_URL"))) {
    throw new Error("DATABASE_URL uses the transaction pooler (port 6543) - add ?pgbouncer=true&connection_limit=1 at the end");
  }
  if (/:6543\//.test(env("DIRECT_URL"))) throw new Error("DIRECT_URL must be the session pooler (port 5432), not the transaction pooler (6543)");
}

/** Create the private documents bucket if it does not exist. */
export async function ensureBucket() {
  const limitMb = Number(env("MAX_UPLOAD_MB") || 15);
  if (storageKind() === "s3") {
    try {
      await s3().send(new HeadBucketCommand({ Bucket: bucketName() }));
      console.log(`  Storage bucket "${bucketName()}" exists.`);
    } catch (e) {
      const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status !== 404 && status !== 400) throw new Error(`Supabase Storage (S3): ${(e as Error).message || status} - check SUPABASE_URL, SUPABASE_S3_REGION and the S3 keys`);
      await s3().send(new CreateBucketCommand({ Bucket: bucketName() })); // S3-created buckets are private
      console.log(`  Storage bucket "${bucketName()}" created (private).`);
    }
    return;
  }
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: buckets, error } = await sb.storage.listBuckets();
  if (error) throw new Error(`Supabase Storage: ${error.message} (check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)`);
  if (!buckets.find((b) => b.name === bucketName() || b.id === bucketName())) {
    const { error: e } = await sb.storage.createBucket(bucketName(), { public: false, fileSizeLimit: `${limitMb}MB`, allowedMimeTypes: ALLOWED_MIME });
    if (e) throw new Error(`Could not create bucket "${bucketName()}": ${e.message}`);
    console.log(`  Storage bucket "${bucketName()}" created (private, ${limitMb} MB limit).`);
  } else console.log(`  Storage bucket "${bucketName()}" exists.`);
}

export function directPrisma() {
  return new PrismaClient({ datasourceUrl: env("DIRECT_URL") });
}

export async function checkRls(prisma: PrismaClient) {
  const rows = await prisma.$queryRaw<Array<{ relname: string; relrowsecurity: boolean }>>`
    SELECT c.relname, c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'`;
  const open = rows.filter((r) => !r.relrowsecurity).map((r) => r.relname);
  if (open.length) throw new Error(`Row-level security is OFF on: ${open.join(", ")}`);
  console.log(`  Row-level security on for all ${rows.length} tables.`);
}

/** Upload, download, confirm there is no public access, delete. */
async function storageRoundTrip() {
  const key = `_healthcheck/${Date.now()}.txt`;
  const text = "capex portal storage check";
  await putFile(key, Buffer.from(text), "text/plain");
  try {
    if ((await getFile(key)).toString() !== text) throw new Error("Download test returned different content");
    console.log("  Upload and download work.");
    const publicUrl = `${env("SUPABASE_URL").replace(/\/+$/, "")}/storage/v1/object/public/${bucketName()}/${key}`;
    const res = await fetch(publicUrl);
    if (res.ok) throw new Error(`Bucket "${bucketName()}" is PUBLIC - anyone with a link can read invoices. Supabase -> Storage -> bucket -> Edit -> turn Public off.`);
    console.log(`  Bucket is private (public link refused: HTTP ${res.status}).`);
  } finally {
    await removeFiles([key]);
  }
}

async function main() {
  requireSettings();
  console.log(`1. Settings present (storage via ${storageKind() === "s3" ? "S3 keys" : "service_role key"}).`);
  console.log("2. Database migrations:");
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: process.env });
  console.log("3. Master lists:");
  execSync("npx prisma db seed", { stdio: "inherit", env: process.env });
  console.log("4. Storage:");
  await ensureBucket();
  console.log("5. Checks:");
  const prisma = directPrisma();
  try {
    await checkRls(prisma);
    console.log(`  Users: ${await prisma.user.count()}, categories: ${await prisma.category.count()}, projects: ${await prisma.project.count()}`);
  } finally {
    await prisma.$disconnect();
  }
  await storageRoundTrip();
  console.log("Supabase is ready.");
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/supabase-setup.ts")) {
  main().catch((e) => {
    console.error("FAILED:", e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
