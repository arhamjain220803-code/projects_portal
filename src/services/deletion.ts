/**
 * Permanent deletion of records (Admin only, permission "record:delete").
 *
 * Rules, so that CAPEX and payments can never change silently:
 *  - a record that other records depend on cannot be deleted: delete or unlink the dependants first
 *    (project -> PIs/POs/invoices, PI -> POs, PO -> invoices/advances);
 *  - an APPROVED invoice cannot be deleted: revoke the approval first (itself audited), and an invoice
 *    with payments cannot be revoked until the payments are reversed;
 *  - every deletion needs a reason and writes an audit entry with a full copy of what was deleted
 *    (the audit log itself is never deleted);
 *  - documents attached to a deleted record are removed with it, including the stored file.
 */
import { unlink } from "node:fs/promises";
import path from "node:path";
import { audit } from "@/lib/audit";
import { prisma, type Tx } from "@/lib/db";
import { badRequest, conflict, notFound } from "@/lib/errors";
import type { ActorRef } from "./types";

export const DELETABLE = ["project", "pi", "po", "invoice", "document", "store", "format", "category", "subcategory"] as const;
export type Deletable = (typeof DELETABLE)[number];

function storageRoot() {
  return path.resolve(process.cwd(), process.env.STORAGE_DIR ?? "./storage/uploads");
}

function needReason(reason: string | null | undefined): string {
  const r = (reason ?? "").trim();
  if (r.length < 3) throw badRequest("Please give a reason for the deletion (at least 3 characters)");
  return r.slice(0, 500);
}

/** Delete document rows matching `where` inside the transaction; returns stored paths to remove afterwards. */
async function deleteDocs(tx: Tx, where: { projectId?: string; piId?: string; poId?: string; invoiceId?: string }) {
  const docs = await tx.document.findMany({ where, select: { id: true, storedPath: true } });
  if (docs.length) {
    const ids = docs.map((d) => d.id);
    await tx.aiExtraction.updateMany({ where: { documentId: { in: ids } }, data: { documentId: null } });
    await tx.document.deleteMany({ where: { id: { in: ids } } });
  }
  return docs.map((d) => d.storedPath);
}

/** Remove stored files after the database change has committed (best effort; a leftover file is harmless). */
async function removeFiles(paths: string[]) {
  const root = storageRoot();
  await Promise.all(
    paths.map(async (rel) => {
      const abs = path.resolve(root, rel);
      if (abs.startsWith(root)) await unlink(abs).catch(() => undefined);
    }),
  );
}

async function run(fn: (tx: Tx) => Promise<string[]>) {
  const files = await prisma.$transaction(fn);
  await removeFiles(files);
  return { deleted: true };
}

export async function deleteInvoice(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const inv = await tx.taxInvoice.findUnique({ where: { id }, include: { poLinks: true, _count: { select: { payments: true } } } });
    if (!inv) throw notFound("Invoice");
    if (inv.approvalStatus === "APPROVED") throw conflict("This invoice is approved and counts toward CAPEX. Revoke the approval first, then delete it.");
    if (inv._count.payments > 0) throw conflict("Payments are recorded against this invoice. Reverse them first.");
    const files = await deleteDocs(tx, { invoiceId: id });
    await tx.emailCommunication.updateMany({ where: { invoiceId: id }, data: { invoiceId: null } });
    await tx.approval.deleteMany({ where: { invoiceId: id } });
    await tx.taxInvoice.delete({ where: { id } }); // PO links and AI extractions cascade
    await audit(tx, { userId: actor.id, action: "INVOICE_DELETED", entityType: "INVOICE", entityId: id, projectId: inv.projectId, before: { ...inv, reason: why } });
    return files;
  });
}

export async function deletePo(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { _count: { select: { invoiceLinks: true, advances: true } } } });
    if (!po) throw notFound("PO");
    if (po._count.invoiceLinks > 0) throw conflict("Invoices are linked to this PO. Delete or unlink them first.");
    if (po._count.advances > 0) throw conflict("Advance payments are recorded against this PO. Reverse them first.");
    const files = await deleteDocs(tx, { poId: id });
    await tx.emailCommunication.updateMany({ where: { poId: id }, data: { poId: null } });
    await tx.approval.deleteMany({ where: { poId: id } });
    await tx.purchaseOrder.delete({ where: { id } });
    await audit(tx, { userId: actor.id, action: "PO_DELETED", entityType: "PO", entityId: id, projectId: po.projectId, before: { ...po, reason: why } });
    return files;
  });
}

export async function deletePi(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const pi = await tx.purchaseIndent.findUnique({ where: { id }, include: { _count: { select: { pos: true } } } });
    if (!pi) throw notFound("PI");
    if (pi._count.pos > 0) throw conflict("POs have been raised against this PI. Delete them first.");
    const files = await deleteDocs(tx, { piId: id });
    await tx.emailCommunication.updateMany({ where: { piId: id }, data: { piId: null } });
    await tx.approval.deleteMany({ where: { piId: id } });
    await tx.purchaseIndent.delete({ where: { id } });
    await audit(tx, { userId: actor.id, action: "PI_DELETED", entityType: "PI", entityId: id, projectId: pi.projectId, before: { ...pi, reason: why } });
    return files;
  });
}

export async function deleteProject(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const p = await tx.project.findUnique({ where: { id }, include: { _count: { select: { pis: true, pos: true, invoices: true } } } });
    if (!p) throw notFound("Project");
    if (p._count.pis + p._count.pos + p._count.invoices > 0) {
      throw conflict(`This project still has ${p._count.pis} PI(s), ${p._count.pos} PO(s) and ${p._count.invoices} invoice(s). Delete those first.`);
    }
    const files = await deleteDocs(tx, { projectId: id });
    await tx.emailCommunication.deleteMany({ where: { projectId: id } });
    await tx.project.delete({ where: { id } }); // project categories cascade; audit history is kept
    await audit(tx, { userId: actor.id, action: "PROJECT_DELETED", entityType: "PROJECT", entityId: id, projectId: null, before: { ...p, reason: why } });
    return files;
  });
}

export async function deleteDocument(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const doc = await tx.document.findUnique({ where: { id } });
    if (!doc) throw notFound("Document");
    await tx.aiExtraction.updateMany({ where: { documentId: id }, data: { documentId: null } });
    await tx.document.delete({ where: { id } });
    await audit(tx, {
      userId: actor.id,
      action: "DOCUMENT_DELETED",
      entityType: doc.docType,
      entityId: doc.invoiceId ?? doc.poId ?? doc.piId ?? doc.projectId,
      projectId: doc.projectId,
      before: { ...doc, reason: why },
    });
    return [doc.storedPath];
  });
}

export async function deleteStore(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const s = await tx.store.findUnique({ where: { id }, include: { _count: { select: { projects: true } } } });
    if (!s) throw notFound("Store");
    if (s._count.projects > 0) throw conflict("Projects use this store. Delete them first, or mark the store inactive.");
    await tx.store.delete({ where: { id } });
    await audit(tx, { userId: actor.id, action: "STORE_DELETED", entityType: "STORE", entityId: id, before: { ...s, reason: why } });
    return [];
  });
}

export async function deleteFormat(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const f = await tx.projectFormat.findUnique({ where: { id }, include: { _count: { select: { projects: true } } } });
    if (!f) throw notFound("Format");
    if (f._count.projects > 0) throw conflict("Projects use this format. Change them first, or mark the format inactive.");
    await tx.projectFormat.delete({ where: { id } });
    await audit(tx, { userId: actor.id, action: "FORMAT_DELETED", entityType: "FORMAT", entityId: id, before: { ...f, reason: why } });
    return [];
  });
}

export async function deleteSubcategory(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const s = await tx.subcategory.findUnique({ where: { id }, include: { _count: { select: { pis: true, invoices: true } } } });
    if (!s) throw notFound("Subcategory");
    if (s._count.pis + s._count.invoices > 0) throw conflict("PIs or invoices use this subcategory. Mark it inactive instead.");
    await tx.subcategory.delete({ where: { id } });
    await audit(tx, { userId: actor.id, action: "SUBCATEGORY_DELETED", entityType: "SUBCATEGORY", entityId: id, before: { ...s, reason: why } });
    return [];
  });
}

export async function deleteCategory(id: string, reason: string | null, actor: ActorRef) {
  const why = needReason(reason);
  return run(async (tx) => {
    const c = await tx.category.findUnique({ where: { id }, include: { subcategories: true, _count: { select: { projectCategories: true } } } });
    if (!c) throw notFound("Category");
    if (c._count.projectCategories > 0) throw conflict("Projects use this category. Remove it from those projects first, or mark it inactive.");
    await tx.subcategory.deleteMany({ where: { categoryId: id } }); // unused, since no project uses the category
    await tx.category.delete({ where: { id } });
    await audit(tx, { userId: actor.id, action: "CATEGORY_DELETED", entityType: "CATEGORY", entityId: id, before: { ...c, reason: why } });
    return [];
  });
}

export const DELETERS: Record<Deletable, (id: string, reason: string | null, actor: ActorRef) => Promise<{ deleted: boolean }>> = {
  project: deleteProject,
  pi: deletePi,
  po: deletePo,
  invoice: deleteInvoice,
  document: deleteDocument,
  store: deleteStore,
  format: deleteFormat,
  category: deleteCategory,
  subcategory: deleteSubcategory,
};
