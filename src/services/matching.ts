/**
 * Orchestrates invoice ↔ PO matching: (optionally) extract the uploaded invoice with AI,
 * compare against linked POs, persist the extraction + comparison for audit, and update
 * the invoice's matchStatus. NEVER touches approvalStatus.
 */
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";
import { describeAiError, getExtractor, type ExtractionOutput } from "@/lib/ai/extractor";
import { compareInvoiceToPos, type ExtractedInvoice } from "@/lib/matching/compare";
import { dec } from "@/lib/money";
import { readDocument } from "./documents";
import type { ActorRef } from "./types";

export async function runMatch(invoiceId: string, actor: ActorRef, opts: { useAi?: boolean; documentId?: string } = {}) {
  const inv = await prisma.taxInvoice.findUnique({
    where: { id: invoiceId },
    include: { poLinks: { include: { po: true } }, documents: { where: { docType: "INVOICE" }, orderBy: { createdAt: "desc" } } },
  });
  if (!inv) throw notFound("Invoice");
  if (inv.poLinks.length === 0) throw badRequest("Invoice has no linked PO to compare against");

  // 1. Extraction (optional)
  let extraction: ExtractionOutput | null = null;
  let extractionError: string | null = null;
  const extractor = opts.useAi === false ? null : getExtractor();
  const docId = opts.documentId ?? inv.documents[0]?.id ?? null;
  if (extractor) {
    if (!docId) {
      extractionError = "No invoice document uploaded - upload the tax invoice to enable AI extraction";
    } else {
      try {
        const { doc, data } = await readDocument(docId);
        if (doc.invoiceId !== inv.id) throw badRequest("Document does not belong to this invoice");
        extraction = await extractor.extract({ data, mimeType: doc.mimeType, fileName: doc.originalName });
      } catch (err) {
        extractionError = describeAiError(err);
      }
    }
  }

  // 2. Comparison
  const pos = await Promise.all(
    inv.poLinks.map(async (l) => {
      const others = await prisma.taxInvoice.aggregate({
        where: { id: { not: inv.id }, approvalStatus: { not: "REJECTED" }, poLinks: { some: { poId: l.poId } } },
        _sum: { totalAmount: true },
      });
      return {
        poNumber: l.po.poNumber,
        vendorName: l.po.vendorName,
        amount: l.po.amount.toString(),
        gstAmount: l.po.gstAmount?.toString() ?? null,
        invoicedByOthers: dec(others._sum.totalAmount).toString(),
      };
    }),
  );
  const extracted: ExtractedInvoice | null = extraction?.extracted ?? null;
  const result = compareInvoiceToPos({
    recorded: {
      vendorName: inv.vendorName,
      invoiceNumber: inv.invoiceNumber,
      taxableAmount: inv.taxableAmount.toString(),
      gstAmount: inv.gstAmount.toString(),
      totalAmount: inv.totalAmount.toString(),
    },
    extracted,
    pos,
  });

  // 3. Persist (audit trail) + update match status (approval untouched)
  return prisma.$transaction(async (tx) => {
    const rec = await tx.aiExtraction.create({
      data: {
        invoiceId: inv.id,
        documentId: extraction ? docId : null,
        provider: extraction?.provider ?? "rule-based",
        model: extraction?.model ?? null,
        extracted: JSON.stringify(extracted),
        comparison: JSON.stringify(result),
        matchStatus: result.status,
        error: extractionError,
        createdById: actor.id,
      },
    });
    await tx.taxInvoice.update({ where: { id: inv.id }, data: { matchStatus: result.status, matchVerifiedAt: null, matchVerifiedById: null } });
    await audit(tx, {
      userId: actor.id,
      action: "INVOICE_MATCH_RUN",
      entityType: "INVOICE",
      entityId: inv.id,
      projectId: inv.projectId,
      before: { matchStatus: inv.matchStatus },
      after: { matchStatus: result.status, extractionId: rec.id, provider: rec.provider, error: extractionError },
    });
    return { extractionId: rec.id, ...result, extracted, extractionError, aiEnabled: !!extractor };
  });
}

/** Authorised user confirms / overrides the match result (PRD §7.4 manual verification). */
export async function verifyMatch(invoiceId: string, status: string, comment: string | null, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const inv = await tx.taxInvoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw notFound("Invoice");
    if (inv.approvalStatus === "APPROVED") throw badRequest("Invoice is already approved; revoke approval to change match verification");
    if (status !== inv.matchStatus && !comment) throw badRequest("A comment is required when overriding the system match result");
    const updated = await tx.taxInvoice.update({
      where: { id: invoiceId },
      data: { matchStatus: status, matchVerifiedAt: new Date(), matchVerifiedById: actor.id },
    });
    await audit(tx, {
      userId: actor.id,
      action: "INVOICE_MATCH_VERIFIED",
      entityType: "INVOICE",
      entityId: invoiceId,
      projectId: inv.projectId,
      before: { matchStatus: inv.matchStatus },
      after: { matchStatus: status, comment },
    });
    return updated;
  });
}
