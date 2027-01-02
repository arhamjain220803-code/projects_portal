/**
 * Where uploaded documents are kept.
 *
 *  - Supabase Storage, private bucket SUPABASE_BUCKET (default "documents"). Required in production.
 *    Either credential works (server only, never sent to the browser):
 *      a) S3 access keys (Storage -> S3 Connection): SUPABASE_URL, SUPABASE_S3_REGION,
 *         SUPABASE_S3_ACCESS_KEY_ID, SUPABASE_S3_SECRET_ACCESS_KEY
 *      b) the service_role key: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *  - A local folder (STORAGE_DIR, default ./storage/uploads) - only outside production, for automated
 *    tests and offline development when Supabase is not configured.
 *
 * Keys look like "2026/12/<uuid>.pdf" and are never shown to users. Files are served only through the
 * authenticated /api/documents/:id route, never straight from the bucket.
 */
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export class StorageError extends Error {}

const env = (k: string) => process.env[k]?.trim() || "";
export const bucketName = () => env("SUPABASE_BUCKET") || "documents";

export function s3Configured() {
  return !!(env("SUPABASE_URL") && env("SUPABASE_S3_ACCESS_KEY_ID") && env("SUPABASE_S3_SECRET_ACCESS_KEY"));
}

let s3client: S3Client | null = null;
export function s3(): S3Client {
  s3client ??= new S3Client({
    forcePathStyle: true,
    region: env("SUPABASE_S3_REGION") || "eu-west-1",
    endpoint: env("SUPABASE_S3_ENDPOINT") || `${env("SUPABASE_URL").replace(/\/+$/, "")}/storage/v1/s3`,
    credentials: { accessKeyId: env("SUPABASE_S3_ACCESS_KEY_ID"), secretAccessKey: env("SUPABASE_S3_SECRET_ACCESS_KEY") },
  });
  return s3client;
}

let client: SupabaseClient | null = null;
function supabase(): SupabaseClient | null {
  if (!env("SUPABASE_URL") || !env("SUPABASE_SERVICE_ROLE_KEY")) return null;
  client ??= createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

export function storageKind(): "s3" | "supabase" | "local" {
  if (s3Configured()) return "s3";
  if (supabase()) return "supabase";
  if (process.env.NODE_ENV === "production") throw new StorageError("Document storage is not configured: set SUPABASE_URL and the Supabase S3 keys (or SUPABASE_SERVICE_ROLE_KEY).");
  return "local";
}

function localPath(rel: string) {
  const root = path.resolve(process.cwd(), env("STORAGE_DIR") || "./storage/uploads");
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(root + path.sep)) throw new StorageError("Invalid document path"); // path traversal guard
  return abs;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function putFile(rel: string, data: Buffer, mimeType: string): Promise<void> {
  const kind = storageKind();
  if (kind === "s3") {
    // IfNoneMatch: never overwrite an existing document
    try {
      await s3().send(new PutObjectCommand({ Bucket: bucketName(), Key: rel, Body: data, ContentType: mimeType, CacheControl: "no-store", IfNoneMatch: "*" }));
    } catch (e) {
      throw new StorageError(`Could not store the document: ${msg(e)}`);
    }
    return;
  }
  if (kind === "supabase") {
    const { error } = await supabase()!.storage.from(bucketName()).upload(rel, data, { contentType: mimeType, upsert: false, cacheControl: "0" });
    if (error) throw new StorageError(`Could not store the document: ${error.message}`);
    return;
  }
  const abs = localPath(rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, data, { flag: "wx" });
}

export async function getFile(rel: string): Promise<Buffer> {
  const kind = storageKind();
  if (kind === "s3") {
    try {
      const out = await s3().send(new GetObjectCommand({ Bucket: bucketName(), Key: rel }));
      return Buffer.from(await out.Body!.transformToByteArray());
    } catch (e) {
      throw new StorageError(`Document file not found: ${msg(e)}`);
    }
  }
  if (kind === "supabase") {
    const { data, error } = await supabase()!.storage.from(bucketName()).download(rel);
    if (error || !data) throw new StorageError(`Document file not found: ${error?.message ?? "empty"}`);
    return Buffer.from(await data.arrayBuffer());
  }
  return readFile(localPath(rel));
}

/** Best effort: a leftover file is harmless, so failures are ignored. */
export async function removeFiles(rels: string[]): Promise<void> {
  if (!rels.length) return;
  const kind = storageKind();
  if (kind === "s3") {
    for (let i = 0; i < rels.length; i += 100) {
      await s3()
        .send(new DeleteObjectsCommand({ Bucket: bucketName(), Delete: { Objects: rels.slice(i, i + 100).map((Key) => ({ Key })), Quiet: true } }))
        .catch(() => undefined);
    }
    return;
  }
  if (kind === "supabase") {
    for (let i = 0; i < rels.length; i += 100) await supabase()!.storage.from(bucketName()).remove(rels.slice(i, i + 100));
    return;
  }
  await Promise.all(rels.map((rel) => unlink(localPath(rel)).catch(() => undefined)));
}
