/**
 * Secure document storage. Files are written outside the web root with random names,
 * validated by extension + magic bytes + size, hashed (SHA-256) and only served through
 * an authenticated download route.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";
import type { ActorRef } from "./types";

const ALLOWED: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".eml": "message/rfc822",
  ".msg": "application/vnd.ms-outlook",
  ".csv": "text/csv",
};

function storageRoot() {
  return path.resolve(process.cwd(), process.env.STORAGE_DIR ?? "./storage/uploads");
}

function maxBytes() {
  return Number(process.env.MAX_UPLOAD_MB ?? 15) * 1024 * 1024;
}

/** Light magic-byte check so a renamed executable cannot pose as a PDF/image. */
function sniff(ext: string, buf: Buffer): boolean {
  const startsWith = (...bytes: number[]) => bytes.every((b, i) => buf[i] === b);
  switch (ext) {
    case ".pdf":
      return buf.subarray(0, 5).toString("latin1") === "%PDF-";
    case ".png":
      return startsWith(0x89, 0x50, 0x4e, 0x47);
    case ".jpg":
    case ".jpeg":
      return startsWith(0xff, 0xd8, 0xff);
    case ".webp":
      return buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP";
    case ".xlsx":
    case ".docx":
      return startsWith(0x50, 0x4b, 0x03, 0x04); // zip
    case ".xls":
    case ".doc":
    case ".msg":
      return startsWith(0xd0, 0xcf, 0x11, 0xe0); // OLE2
    default:
      return !startsWith(0x4d, 0x5a); // reject PE executables for text formats
  }
}

export interface UploadTarget {
  docType: "PI" | "PO" | "INVOICE" | "EMAIL" | "OTHER";
  projectId: string;
  piId?: string | null;
  poId?: string | null;
  invoiceId?: string | null;
}

/** Validate an uploaded file (extension allowlist, size, magic bytes) and read it into memory. */
export async function readUpload(file: File) {
  const originalName = path.basename(file.name || "document").slice(0, 200);
  const ext = path.extname(originalName).toLowerCase();
  if (!ALLOWED[ext]) throw badRequest(`File type ${ext || "(none)"} is not allowed. Allowed: ${Object.keys(ALLOWED).join(", ")}`);
  if (file.size === 0) throw badRequest("File is empty");
  if (file.size > maxBytes()) throw badRequest(`File exceeds the ${process.env.MAX_UPLOAD_MB ?? 15} MB limit`);
  const buf = Buffer.from(await file.arrayBuffer());
  if (!sniff(ext, buf)) throw badRequest("File content does not match its extension");
  return { originalName, ext, buf, mimeType: ALLOWED[ext] };
}

export async function saveDocument(file: File, target: UploadTarget, actor: ActorRef) {
  const { originalName, ext, buf } = await readUpload(file);

  // Validate the target record exists and belongs to the project.
  const project = await prisma.project.findUnique({ where: { id: target.projectId } });
  if (!project) throw badRequest("Project does not exist");
  if (target.piId && !(await prisma.purchaseIndent.findFirst({ where: { id: target.piId, projectId: target.projectId } }))) throw badRequest("PI not found in project");
  if (target.poId && !(await prisma.purchaseOrder.findFirst({ where: { id: target.poId, projectId: target.projectId } }))) throw badRequest("PO not found in project");
  if (target.invoiceId && !(await prisma.taxInvoice.findFirst({ where: { id: target.invoiceId, projectId: target.projectId } }))) throw badRequest("Invoice not found in project");

  const sha256 = createHash("sha256").update(buf).digest("hex");
  const now = new Date();
  const rel = path.join(String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, "0"), `${randomUUID()}${ext}`);
  const abs = path.join(storageRoot(), rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, buf, { flag: "wx" });

  return prisma.$transaction(async (tx) => {
    const doc = await tx.document.create({
      data: {
        docType: target.docType,
        projectId: target.projectId,
        piId: target.piId ?? null,
        poId: target.poId ?? null,
        invoiceId: target.invoiceId ?? null,
        originalName,
        storedPath: rel.split(path.sep).join("/"),
        mimeType: ALLOWED[ext],
        sizeBytes: buf.length,
        sha256,
        uploadedById: actor.id,
      },
    });
    const dupes = await tx.document.count({ where: { sha256, id: { not: doc.id } } });
    await audit(tx, { userId: actor.id, action: "DOCUMENT_UPLOADED", entityType: target.docType, entityId: target.invoiceId ?? target.poId ?? target.piId ?? target.projectId, projectId: target.projectId, after: { documentId: doc.id, originalName, sha256 } });
    return { document: doc, warnings: dupes > 0 ? ["An identical file has already been uploaded elsewhere in the portal."] : [] };
  });
}

export async function readDocument(id: string) {
  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) throw notFound("Document");
  const abs = path.resolve(storageRoot(), doc.storedPath);
  if (!abs.startsWith(storageRoot())) throw notFound("Document"); // path traversal guard
  const data = await readFile(abs);
  return { doc, data };
}
