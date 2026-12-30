import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { badRequest, conflict, notFound } from "@/lib/errors";
import type { piSchema, piUpdateSchema, statusActionSchema } from "@/lib/validation";
import { planDocTransition } from "./lifecycle";
import type { ActorRef } from "./types";

/** Validates Store → Project → Category → Subcategory consistency. */
async function assertHierarchy(tx: Prisma.TransactionClient, projectId: string, projectCategoryId: string, subcategoryId: string) {
  const pc = await tx.projectCategory.findUnique({ where: { id: projectCategoryId } });
  if (!pc || pc.projectId !== projectId) throw badRequest("Category is not enabled on this project");
  const sc = await tx.subcategory.findUnique({ where: { id: subcategoryId } });
  if (!sc || sc.categoryId !== pc.categoryId) throw badRequest("Subcategory does not belong to the selected category");
  if (!sc.active) throw badRequest("Subcategory is inactive");
}

export async function createPi(data: z.infer<typeof piSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({ where: { id: data.projectId } });
    if (!project) throw notFound("Project");
    if (project.status === "CANCELLED" || project.status === "COMPLETED") throw badRequest(`Project is ${project.status.toLowerCase()}; new PIs are not allowed`);
    await assertHierarchy(tx, data.projectId, data.projectCategoryId, data.subcategoryId);
    const pi = await tx.purchaseIndent.create({ data: { ...data, status: "DRAFT", createdById: actor.id } });
    await audit(tx, { userId: actor.id, action: "PI_CREATED", entityType: "PI", entityId: pi.id, projectId: pi.projectId, after: pi });
    return pi;
  });
}

export async function updatePi(id: string, data: z.infer<typeof piUpdateSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.purchaseIndent.findUnique({ where: { id } });
    if (!before) throw notFound("PI");
    const amountOrHierarchyChange = data.amount !== undefined || data.projectCategoryId || data.subcategoryId || data.piNumber;
    if (amountOrHierarchyChange && !["DRAFT", "REJECTED"].includes(before.status)) {
      throw badRequest("PI number, amount and category can only be edited while the PI is Draft or Rejected");
    }
    if (data.projectCategoryId || data.subcategoryId) {
      const poCount = await tx.purchaseOrder.count({ where: { piId: id } });
      if (poCount > 0) throw conflict("Cannot change category/subcategory of a PI that already has POs");
      await assertHierarchy(tx, before.projectId, data.projectCategoryId ?? before.projectCategoryId, data.subcategoryId ?? before.subcategoryId);
    }
    const pi = await tx.purchaseIndent.update({ where: { id }, data });
    await audit(tx, { userId: actor.id, action: "PI_UPDATED", entityType: "PI", entityId: id, projectId: pi.projectId, before, after: pi });
    return pi;
  });
}

export async function piAction(id: string, input: z.infer<typeof statusActionSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.purchaseIndent.findUnique({ where: { id } });
    if (!before) throw notFound("PI");
    if (input.action === "CANCEL") {
      const activePos = await tx.purchaseOrder.count({ where: { piId: id, status: { notIn: ["CANCELLED", "REJECTED"] } } });
      if (activePos > 0) throw conflict("Cancel or reject the linked POs before cancelling this PI");
    }
    const plan = planDocTransition(before, input.action, actor, input);
    const pi = await tx.purchaseIndent.update({ where: { id }, data: plan.data });
    await tx.approval.create({
      data: { entityType: "PI", piId: id, action: input.action, fromStatus: before.status, toStatus: plan.to, comment: input.comment, userId: actor.id },
    });
    await audit(tx, { userId: actor.id, action: `PI_${input.action}`, entityType: "PI", entityId: id, projectId: pi.projectId, before, after: pi });
    return pi;
  });
}

export async function getPi(id: string) {
  const pi = await prisma.purchaseIndent.findUnique({
    where: { id },
    include: {
      project: { include: { store: true } },
      projectCategory: { include: { category: true } },
      subcategory: true,
      pos: { include: { _count: { select: { invoiceLinks: true } } }, orderBy: { poDate: "desc" } },
      documents: { include: { uploadedBy: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      emails: { orderBy: { emailDate: "desc" } },
      approvals: { include: { user: { select: { name: true } } }, orderBy: { createdAt: "desc" } },
      submittedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
    },
  });
  if (!pi) throw notFound("PI");
  return pi;
}

export function listPis(where: Prisma.PurchaseIndentWhereInput = {}) {
  return prisma.purchaseIndent.findMany({
    where,
    include: { project: { include: { store: true } }, projectCategory: { include: { category: true } }, subcategory: true, _count: { select: { pos: true } } },
    orderBy: { piDate: "desc" },
    take: 500,
  });
}
