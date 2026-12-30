/**
 * Email communication references linked to projects / PIs / POs / invoices (PRD §10).
 * Linking or verifying an email NEVER changes an invoice's approval status.
 */
import type { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { badRequest, conflict, notFound } from "@/lib/errors";
import type { emailLinkSchema } from "@/lib/validation";
import type { ActorRef } from "./types";

export async function linkEmail(input: z.infer<typeof emailLinkSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({ where: { id: input.projectId } });
    if (!project) throw badRequest("Project does not exist");
    if (input.piId && !(await tx.purchaseIndent.findFirst({ where: { id: input.piId, projectId: input.projectId } }))) throw badRequest("PI not in project");
    if (input.poId && !(await tx.purchaseOrder.findFirst({ where: { id: input.poId, projectId: input.projectId } }))) throw badRequest("PO not in project");
    if (input.invoiceId && !(await tx.taxInvoice.findFirst({ where: { id: input.invoiceId, projectId: input.projectId } }))) throw badRequest("Invoice not in project");
    if (input.externalMessageId) {
      const dup = await tx.emailCommunication.findFirst({
        where: { externalMessageId: input.externalMessageId, projectId: input.projectId, piId: input.piId, poId: input.poId, invoiceId: input.invoiceId },
      });
      if (dup) throw conflict("This email is already linked to the same record");
    }
    const { attachments, ...rest } = input;
    const email = await tx.emailCommunication.create({
      data: { ...rest, attachments: attachments ? JSON.stringify(attachments) : null, createdById: actor.id },
    });
    await audit(tx, { userId: actor.id, action: "EMAIL_LINKED", entityType: "EMAIL", entityId: email.id, projectId: email.projectId, after: email });
    return email;
  });
}

export async function verifyEmail(id: string, status: "UNVERIFIED" | "VERIFIED" | "REJECTED", actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.emailCommunication.findUnique({ where: { id } });
    if (!before) throw notFound("Email reference");
    const email = await tx.emailCommunication.update({
      where: { id },
      data: { verificationStatus: status, verifiedById: status === "UNVERIFIED" ? null : actor.id, verifiedAt: status === "UNVERIFIED" ? null : new Date() },
    });
    await audit(tx, { userId: actor.id, action: `EMAIL_${status}`, entityType: "EMAIL", entityId: id, projectId: email.projectId, before: { verificationStatus: before.verificationStatus }, after: { verificationStatus: status } });
    return email;
  });
}

export async function unlinkEmail(id: string, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.emailCommunication.findUnique({ where: { id } });
    if (!before) throw notFound("Email reference");
    await tx.emailCommunication.delete({ where: { id } });
    await audit(tx, { userId: actor.id, action: "EMAIL_UNLINKED", entityType: "EMAIL", entityId: id, projectId: before.projectId, before });
  });
}

export function listEmails(projectId?: string) {
  return prisma.emailCommunication.findMany({
    where: projectId ? { projectId } : {},
    include: {
      project: { select: { id: true, name: true } },
      pi: { select: { id: true, piNumber: true } },
      po: { select: { id: true, poNumber: true } },
      invoice: { select: { id: true, invoiceNumber: true } },
      verifiedBy: { select: { name: true } },
    },
    orderBy: { emailDate: "desc" },
    take: 500,
  });
}
