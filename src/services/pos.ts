import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { dec } from "@/lib/money";
import type { poSchema, poUpdateSchema, statusActionSchema } from "@/lib/validation";
import { planDocTransition } from "./lifecycle";
import type { ActorRef } from "./types";

function assertGst(amount: string | undefined, gst: string | null | undefined) {
  if (amount !== undefined && gst && dec(gst).gt(dec(amount))) throw badRequest("PO GST amount cannot exceed the PO amount");
}

/**
 * Create a PO linked to an existing PI. Returns a non-blocking warning when cumulative
 * PO value exceeds the PI amount (business rule pending - CLARIFICATIONS #5).
 */
export async function createPo(data: z.infer<typeof poSchema>, actor: ActorRef) {
  assertGst(data.amount, data.gstAmount);
  return prisma.$transaction(async (tx) => {
    const pi = await tx.purchaseIndent.findUnique({ where: { id: data.piId } });
    if (!pi) throw badRequest("Linked PI does not exist");
    if (["CANCELLED", "REJECTED"].includes(pi.status)) throw badRequest(`Cannot raise a PO against a ${pi.status.toLowerCase()} PI`);
    const po = await tx.purchaseOrder.create({ data: { ...data, projectId: pi.projectId, status: "DRAFT", createdById: actor.id } });
    await audit(tx, { userId: actor.id, action: "PO_CREATED", entityType: "PO", entityId: po.id, projectId: po.projectId, after: po });

    const agg = await tx.purchaseOrder.aggregate({ where: { piId: pi.id, status: { notIn: ["CANCELLED", "REJECTED"] } }, _sum: { amount: true } });
    const warnings: string[] = [];
    if (dec(agg._sum.amount).gt(dec(pi.amount))) {
      warnings.push(`Total PO value (${dec(agg._sum.amount).toFixed(2)}) exceeds PI ${pi.piNumber} amount (${dec(pi.amount).toFixed(2)}).`);
    }
    return { po, warnings };
  });
}

export async function updatePo(id: string, data: z.infer<typeof poUpdateSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.purchaseOrder.findUnique({ where: { id } });
    if (!before) throw notFound("PO");
    const financialChange = data.amount !== undefined || data.gstAmount !== undefined || data.poNumber || data.vendorName;
    if (financialChange && !["DRAFT", "REJECTED"].includes(before.status)) {
      throw badRequest("PO number, vendor and amounts can only be edited while the PO is Draft or Rejected");
    }
    assertGst(data.amount ?? before.amount.toString(), data.gstAmount === undefined ? before.gstAmount?.toString() : data.gstAmount);
    const po = await tx.purchaseOrder.update({ where: { id }, data });
    await audit(tx, { userId: actor.id, action: "PO_UPDATED", entityType: "PO", entityId: id, projectId: po.projectId, before, after: po });
    return po;
  });
}

export async function poAction(id: string, input: z.infer<typeof statusActionSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.purchaseOrder.findUnique({ where: { id } });
    if (!before) throw notFound("PO");
    if (input.action === "CANCEL") {
      const activeInv = await tx.invoicePoMapping.count({ where: { poId: id, invoice: { approvalStatus: { not: "REJECTED" } } } });
      if (activeInv > 0) throw conflict("This PO has active invoices; reject them before cancelling the PO");
      const advances = await tx.payment.count({ where: { poId: id, kind: "ADVANCE" } });
      if (advances > 0) throw conflict("Advance payments are recorded against this PO; reverse them before cancelling the PO");
    }
    const plan = planDocTransition(before, input.action, actor, input);
    const po = await tx.purchaseOrder.update({ where: { id }, data: plan.data });
    await tx.approval.create({
      data: { entityType: "PO", poId: id, action: input.action, fromStatus: before.status, toStatus: plan.to, comment: input.comment, userId: actor.id },
    });
    await audit(tx, { userId: actor.id, action: `PO_${input.action}`, entityType: "PO", entityId: id, projectId: po.projectId, before, after: po });
    return po;
  });
}

export async function getPo(id: string) {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: {
      project: { include: { store: true } },
      pi: { include: { subcategory: true, projectCategory: { include: { category: true } } } },
      invoiceLinks: { include: { invoice: true } },
      advances: {
        include: { createdBy: { select: { name: true } }, adjustments: { include: { invoice: { select: { id: true, invoiceNumber: true } } } } },
        orderBy: { paymentDate: "desc" },
      },
      documents: { include: { uploadedBy: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      emails: { orderBy: { emailDate: "desc" } },
      approvals: { include: { user: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      submittedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
    },
  });
  if (!po) throw notFound("PO");
  return po;
}

export function listPos(where: Prisma.PurchaseOrderWhereInput = {}) {
  return prisma.purchaseOrder.findMany({
    where,
    include: {
      project: { include: { store: true } },
      pi: { include: { subcategory: true, projectCategory: { include: { category: true } } } },
      _count: { select: { invoiceLinks: true } },
    },
    orderBy: { poDate: "desc" },
    take: 500,
  });
}
