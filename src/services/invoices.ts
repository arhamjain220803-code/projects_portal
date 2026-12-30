import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AMOUNT_TOLERANCE } from "@/lib/constants";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { approxEqual, dec, sum } from "@/lib/money";
import { can } from "@/lib/permissions";
import type { invoiceActionSchema, invoiceSchema, invoiceUpdateSchema } from "@/lib/validation";
import type { ActorRef } from "./types";

import { normalizeVendor } from "@/lib/vendor";
export { normalizeVendor };

export function normalizeInvoiceNumber(n: string): string {
  return n.trim().toUpperCase();
}

function assertTotals(taxable: string, gst: string, total: string) {
  if (!approxEqual(dec(taxable).plus(dec(gst)), dec(total), AMOUNT_TOLERANCE)) {
    throw badRequest(`Invoice net value (${total}) must equal taxable amount + GST (${dec(taxable).plus(dec(gst)).toFixed(2)})`);
  }
}

/** Resolve POs for an invoice and enforce that they share a project + category + subcategory. */
async function resolvePos(tx: Prisma.TransactionClient, poIds: string[]) {
  const unique = [...new Set(poIds)];
  const pos = await tx.purchaseOrder.findMany({ where: { id: { in: unique } }, include: { pi: true } });
  if (pos.length !== unique.length) throw badRequest("One or more linked POs do not exist");
  for (const po of pos) {
    if (["CANCELLED", "REJECTED"].includes(po.status)) throw badRequest(`PO ${po.poNumber} is ${po.status.toLowerCase()} and cannot be invoiced`);
  }
  const projectIds = new Set(pos.map((p) => p.projectId));
  if (projectIds.size > 1) throw badRequest("All linked POs must belong to the same project");
  const subKeys = new Set(pos.map((p) => `${p.pi.projectCategoryId}:${p.pi.subcategoryId}`));
  if (subKeys.size > 1) {
    // Avoids silently splitting one invoice's CAPEX across categories - CLARIFICATIONS #7.
    throw badRequest("Linked POs belong to different categories/subcategories. An invoice spanning multiple subcategories is not supported yet - raise separate invoices or confirm the split rule.");
  }
  return { pos, projectId: pos[0].projectId, projectCategoryId: pos[0].pi.projectCategoryId, subcategoryId: pos[0].pi.subcategoryId };
}

async function assertNotDuplicate(tx: Prisma.TransactionClient, vendorKey: string, invoiceNumber: string, excludeId?: string) {
  const dup = await tx.taxInvoice.findFirst({ where: { vendorKey, invoiceNumber, ...(excludeId ? { id: { not: excludeId } } : {}) } });
  if (dup) throw conflict(`Duplicate invoice: ${invoiceNumber} from this vendor already exists (status ${dup.approvalStatus}).`);
}

/** Non-blocking checks surfaced to the user after save. */
async function invoiceWarnings(tx: Prisma.TransactionClient, invoiceId: string) {
  const inv = await tx.taxInvoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { poLinks: { include: { po: true } } } });
  const warnings: string[] = [];
  for (const link of inv.poLinks) {
    if (normalizeVendor(link.po.vendorName) !== inv.vendorKey) warnings.push(`Vendor "${inv.vendorName}" differs from PO ${link.po.poNumber} vendor "${link.po.vendorName}".`);
    const agg = await tx.taxInvoice.aggregate({
      where: { poLinks: { some: { poId: link.poId } }, approvalStatus: { not: "REJECTED" } },
      _sum: { totalAmount: true },
    });
    if (inv.poLinks.length === 1 && dec(agg._sum.totalAmount).gt(dec(link.po.amount).plus(AMOUNT_TOLERANCE))) {
      warnings.push(`Invoices against PO ${link.po.poNumber} total ${dec(agg._sum.totalAmount).toFixed(2)}, exceeding the PO amount ${dec(link.po.amount).toFixed(2)}.`);
    }
  }
  return warnings;
}

export async function createInvoice(input: z.infer<typeof invoiceSchema>, actor: ActorRef) {
  const { poIds, allocations, ...data } = input;
  assertTotals(data.taxableAmount, data.gstAmount, data.totalAmount);
  const invoiceNumber = normalizeInvoiceNumber(data.invoiceNumber);
  const vendorKey = normalizeVendor(data.vendorName);
  if (!vendorKey) throw badRequest("Vendor name is not valid");

  const allocTotal = sum(Object.values(allocations ?? {}));
  if (allocTotal.gt(dec(data.totalAmount).plus(AMOUNT_TOLERANCE))) throw badRequest("PO allocations exceed the invoice net value");

  return prisma.$transaction(async (tx) => {
    const resolved = await resolvePos(tx, poIds);
    await assertNotDuplicate(tx, vendorKey, invoiceNumber);
    const invoice = await tx.taxInvoice.create({
      data: {
        ...data,
        invoiceNumber,
        vendorKey,
        projectId: resolved.projectId,
        projectCategoryId: resolved.projectCategoryId,
        subcategoryId: resolved.subcategoryId,
        approvalStatus: "DRAFT",
        matchStatus: "PENDING_VERIFICATION",
        paymentStatus: "PENDING",
        createdById: actor.id,
      },
    });
    for (const po of resolved.pos) {
      await tx.invoicePoMapping.create({
        data: { invoiceId: invoice.id, poId: po.id, allocatedAmount: allocations?.[po.id] ?? (resolved.pos.length === 1 ? data.totalAmount : null) },
      });
    }
    await audit(tx, { userId: actor.id, action: "INVOICE_CREATED", entityType: "INVOICE", entityId: invoice.id, projectId: invoice.projectId, after: { ...invoice, poIds } });
    return { invoice, warnings: await invoiceWarnings(tx, invoice.id) };
  });
}

const EDITABLE_STATUSES = ["DRAFT", "SUBMITTED", "REJECTED", "DISPUTED"];

export async function updateInvoice(id: string, data: z.infer<typeof invoiceUpdateSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.taxInvoice.findUnique({ where: { id } });
    if (!before) throw notFound("Invoice");
    const financial = ["invoiceNumber", "vendorName", "taxableAmount", "gstAmount", "totalAmount", "invoiceDate"].some((k) => (data as Record<string, unknown>)[k] !== undefined);
    if (financial && !EDITABLE_STATUSES.includes(before.approvalStatus)) {
      throw badRequest("An approved invoice cannot be edited. Revoke the approval first.");
    }
    const taxable = data.taxableAmount ?? before.taxableAmount.toString();
    const gst = data.gstAmount ?? before.gstAmount.toString();
    const total = data.totalAmount ?? before.totalAmount.toString();
    assertTotals(taxable, gst, total);

    const update: Prisma.TaxInvoiceUpdateInput = { ...data };
    if (data.invoiceNumber) update.invoiceNumber = normalizeInvoiceNumber(data.invoiceNumber);
    if (data.vendorName) update.vendorKey = normalizeVendor(data.vendorName);
    if (data.invoiceNumber || data.vendorName) {
      await assertNotDuplicate(tx, (update.vendorKey as string) ?? before.vendorKey, (update.invoiceNumber as string) ?? before.invoiceNumber, id);
    }
    // Any change to matched fields invalidates a previous match verification.
    if (financial) {
      update.matchStatus = "PENDING_VERIFICATION";
      update.matchVerifiedAt = null;
      update.matchVerifiedBy = { disconnect: true };
    }
    const invoice = await tx.taxInvoice.update({ where: { id }, data: update });
    await audit(tx, { userId: actor.id, action: "INVOICE_UPDATED", entityType: "INVOICE", entityId: id, projectId: invoice.projectId, before, after: invoice });
    return { invoice, warnings: await invoiceWarnings(tx, id) };
  });
}

export async function linkInvoicePo(invoiceId: string, poId: string, allocatedAmount: string | null, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const inv = await tx.taxInvoice.findUnique({ where: { id: invoiceId }, include: { poLinks: true } });
    if (!inv) throw notFound("Invoice");
    if (!EDITABLE_STATUSES.includes(inv.approvalStatus)) throw badRequest("PO links of an approved invoice cannot be changed");
    const resolved = await resolvePos(tx, [...inv.poLinks.map((l) => l.poId), poId]);
    if (resolved.projectCategoryId !== inv.projectCategoryId || resolved.subcategoryId !== inv.subcategoryId) {
      throw badRequest("PO belongs to a different category/subcategory than this invoice");
    }
    const link = await tx.invoicePoMapping.create({ data: { invoiceId, poId, allocatedAmount } });
    await tx.taxInvoice.update({ where: { id: invoiceId }, data: { matchStatus: "PENDING_VERIFICATION", matchVerifiedAt: null, matchVerifiedById: null } });
    await audit(tx, { userId: actor.id, action: "INVOICE_PO_LINKED", entityType: "INVOICE", entityId: invoiceId, projectId: inv.projectId, after: link });
    return link;
  });
}

export async function unlinkInvoicePo(invoiceId: string, poId: string, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const inv = await tx.taxInvoice.findUnique({ where: { id: invoiceId }, include: { poLinks: true } });
    if (!inv) throw notFound("Invoice");
    if (!EDITABLE_STATUSES.includes(inv.approvalStatus)) throw badRequest("PO links of an approved invoice cannot be changed");
    if (inv.poLinks.length <= 1) throw badRequest("An invoice must stay linked to at least one PO");
    const link = inv.poLinks.find((l) => l.poId === poId);
    if (!link) throw notFound("PO link");
    await tx.invoicePoMapping.delete({ where: { id: link.id } });
    await tx.taxInvoice.update({ where: { id: invoiceId }, data: { matchStatus: "PENDING_VERIFICATION", matchVerifiedAt: null, matchVerifiedById: null } });
    await audit(tx, { userId: actor.id, action: "INVOICE_PO_UNLINKED", entityType: "INVOICE", entityId: invoiceId, projectId: inv.projectId, before: link });
  });
}

/**
 * Invoice approval workflow. Only APPROVE moves an invoice into CAPEX; REVOKE takes it
 * back out (with an audit entry). AI/email matching never calls this.
 */
export const INVOICE_TRANSITIONS = {
  SUBMIT: { from: ["DRAFT", "REJECTED", "DISPUTED"], to: "SUBMITTED", perm: "txn:write" },
  APPROVE: { from: ["SUBMITTED"], to: "APPROVED", perm: "invoice:approve" },
  REJECT: { from: ["SUBMITTED", "DISPUTED"], to: "REJECTED", perm: "invoice:approve" },
  DISPUTE: { from: ["SUBMITTED"], to: "DISPUTED", perm: "invoice:approve" },
  REVOKE: { from: ["APPROVED"], to: "SUBMITTED", perm: "invoice:approve" },
  COMPLETE: { from: ["APPROVED"], to: "APPROVED", perm: "invoice:approve" },
} as const;

export async function invoiceAction(id: string, input: z.infer<typeof invoiceActionSchema>, actor: ActorRef) {
  const t = INVOICE_TRANSITIONS[input.action];
  if (!can(actor.role, t.perm)) throw forbidden();
  return prisma.$transaction(async (tx) => {
    const before = await tx.taxInvoice.findUnique({ where: { id }, include: { poLinks: true, payments: true } });
    if (!before) throw notFound("Invoice");
    if (!(t.from as readonly string[]).includes(before.approvalStatus)) {
      throw badRequest(`Cannot ${input.action.toLowerCase()} an invoice in status ${before.approvalStatus}`);
    }
    if (["REJECT", "DISPUTE", "REVOKE"].includes(input.action) && !input.comment) {
      throw badRequest("A comment is required for this action");
    }
    const at = input.date ?? new Date();
    const data: Prisma.TaxInvoiceUncheckedUpdateInput = { approvalStatus: t.to };

    switch (input.action) {
      case "SUBMIT":
        if (before.poLinks.length === 0) throw badRequest("Link the invoice to a PO before submitting");
        data.submissionDate = before.submissionDate ?? at;
        data.submittedById = actor.id;
        break;
      case "APPROVE":
        if (before.poLinks.length === 0) throw badRequest("Invoice has no linked PO");
        if (before.matchStatus !== "MATCHED" && !input.comment) {
          throw badRequest(`Match status is ${before.matchStatus}. Add a comment explaining why you are approving without a verified match.`);
        }
        data.approvalDate = at;
        data.approvedById = actor.id;
        break;
      case "REVOKE":
        if (before.payments.length > 0) throw conflict("Payments are recorded against this invoice. Reverse the payments before revoking approval.");
        data.approvalDate = null;
        data.approvedById = null;
        data.completionDate = null;
        break;
      case "COMPLETE":
        data.completionDate = at;
        break;
    }

    const invoice = await tx.taxInvoice.update({ where: { id }, data });
    await tx.approval.create({
      data: { entityType: "INVOICE", invoiceId: id, action: input.action, fromStatus: before.approvalStatus, toStatus: t.to, comment: input.comment, userId: actor.id },
    });
    const capexEffect =
      input.action === "APPROVE" ? "ADDED_TO_CAPEX" : input.action === "REVOKE" ? "REMOVED_FROM_CAPEX" : "NO_CAPEX_CHANGE";
    await audit(tx, {
      userId: actor.id,
      action: input.action === "REVOKE" ? "INVOICE_APPROVAL_REVOKED" : `INVOICE_${input.action}`,
      entityType: "INVOICE",
      entityId: id,
      projectId: invoice.projectId,
      before: { approvalStatus: before.approvalStatus, totalAmount: before.totalAmount, taxableAmount: before.taxableAmount },
      after: { approvalStatus: invoice.approvalStatus, capexEffect, comment: input.comment },
    });
    return invoice;
  });
}

export async function getInvoice(id: string) {
  const inv = await prisma.taxInvoice.findUnique({
    where: { id },
    include: {
      project: { include: { store: true } },
      projectCategory: { include: { category: true } },
      subcategory: true,
      poLinks: { include: { po: { include: { pi: true } } } },
      approvals: { include: { user: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      payments: { include: { createdBy: { select: { name: true } } }, orderBy: { paymentDate: "desc" } },
      documents: { include: { uploadedBy: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      emails: { include: { verifiedBy: { select: { name: true } } }, orderBy: { emailDate: "desc" } },
      aiExtractions: { include: { createdBy: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      submittedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      matchVerifiedBy: { select: { name: true } },
    },
  });
  if (!inv) throw notFound("Invoice");
  return inv;
}

export function listInvoices(where: Prisma.TaxInvoiceWhereInput = {}) {
  return prisma.taxInvoice.findMany({
    where,
    include: {
      project: { include: { store: true } },
      projectCategory: { include: { category: true } },
      subcategory: true,
      poLinks: { include: { po: { select: { id: true, poNumber: true } } } },
      payments: { select: { amount: true } },
    },
    orderBy: { invoiceDate: "desc" },
    take: 500,
  });
}
