/**
 * Payment tracking (PRD §11). Payments are independent of CAPEX and never change approvalStatus.
 *
 * Three kinds of payment row (see docs/CLARIFICATIONS.md #20):
 *  - INVOICE            paid against an APPROVED tax invoice
 *  - ADVANCE            paid against an APPROVED/COMPLETED PO before the invoice arrives
 *  - ADVANCE_ADJUSTMENT part of an advance applied to an approved invoice raised on that PO.
 *                       It counts as "paid" on the invoice and reduces the advance's open balance.
 */
import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { ADVANCE_PO_STATUSES, AMOUNT_TOLERANCE, type PaymentStatus } from "@/lib/constants";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { dec, sum } from "@/lib/money";
import type { advanceAdjustSchema, paymentSchema } from "@/lib/validation";
import type { ActorRef } from "./types";

type Tx = Prisma.TransactionClient;

/** Derive payment status from amounts paid. ON_HOLD is a manual override kept until released. */
export function derivePaymentStatus(payable: Prisma.Decimal, paid: Prisma.Decimal, onHold = false): PaymentStatus {
  if (onHold) return "ON_HOLD";
  if (paid.lte(0)) return "PENDING";
  if (paid.gte(payable.minus(AMOUNT_TOLERANCE))) return "PAID";
  return "PARTIALLY_PAID";
}

/** Open (unadjusted) balance of an advance. */
export function advanceBalance(advance: { amount: Prisma.Decimal; adjustments: Array<{ amount: Prisma.Decimal }> }) {
  return dec(advance.amount).minus(sum(advance.adjustments.map((a) => a.amount)));
}

async function recompute(tx: Tx, invoiceId: string) {
  const inv = await tx.taxInvoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { payments: true } });
  const paid = sum(inv.payments.map((p) => p.amount)); // includes ADVANCE_ADJUSTMENT rows
  const status = derivePaymentStatus(dec(inv.totalAmount), paid, inv.paymentStatus === "ON_HOLD");
  if (status !== inv.paymentStatus) await tx.taxInvoice.update({ where: { id: invoiceId }, data: { paymentStatus: status } });
  return { paid, status };
}

async function loadPayableInvoice(tx: Tx, invoiceId: string) {
  const inv = await tx.taxInvoice.findUnique({ where: { id: invoiceId }, include: { payments: true, poLinks: true } });
  if (!inv) throw notFound("Invoice");
  if (inv.approvalStatus !== "APPROVED") throw badRequest("Payments can only be recorded against approved invoices");
  if (inv.paymentStatus === "ON_HOLD") throw badRequest("Payment is on hold for this invoice. Release the hold first.");
  const paid = sum(inv.payments.map((p) => p.amount));
  return { inv, paid, outstanding: dec(inv.totalAmount).minus(paid) };
}

// ---------------------------------------------------------------- invoice payments

export async function addPayment(invoiceId: string, data: z.infer<typeof paymentSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const { inv, paid: alreadyPaid, outstanding } = await loadPayableInvoice(tx, invoiceId);
    if (dec(data.amount).gt(outstanding.plus(AMOUNT_TOLERANCE))) {
      throw badRequest(`Payment exceeds the outstanding amount (${outstanding.toFixed(2)})`);
    }
    const payment = await tx.payment.create({ data: { ...data, kind: "INVOICE", invoiceId, createdById: actor.id } });
    const result = await recompute(tx, invoiceId);
    await audit(tx, {
      userId: actor.id,
      action: "PAYMENT_RECORDED",
      entityType: "INVOICE",
      entityId: invoiceId,
      projectId: inv.projectId,
      before: { paymentStatus: inv.paymentStatus, paid: alreadyPaid },
      after: { payment, paymentStatus: result.status, paid: result.paid },
    });
    return { payment, ...result };
  });
}

// ---------------------------------------------------------------- PO advances

export async function addAdvance(poId: string, data: z.infer<typeof paymentSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({ where: { id: poId }, include: { advances: true } });
    if (!po) throw notFound("PO");
    if (!(ADVANCE_PO_STATUSES as readonly string[]).includes(po.status)) {
      throw badRequest(`Advances can only be paid against an approved PO (this PO is ${po.status})`);
    }
    const advanced = sum(po.advances.map((a) => a.amount));
    const room = dec(po.amount).minus(advanced);
    if (dec(data.amount).gt(room.plus(AMOUNT_TOLERANCE))) {
      throw badRequest(`Total advances cannot exceed the PO value. Maximum further advance: ${room.toFixed(2)}`);
    }
    const payment = await tx.payment.create({ data: { ...data, kind: "ADVANCE", poId, createdById: actor.id } });
    await audit(tx, {
      userId: actor.id,
      action: "ADVANCE_PAYMENT_RECORDED",
      entityType: "PO",
      entityId: poId,
      projectId: po.projectId,
      before: { advanced },
      after: { payment, advanced: advanced.plus(dec(data.amount)) },
    });
    return { payment, advanced: advanced.plus(dec(data.amount)) };
  });
}

/** Apply (part of) a PO advance to an approved invoice raised against that PO. */
export async function adjustAdvance(invoiceId: string, data: z.infer<typeof advanceAdjustSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const { inv, paid, outstanding } = await loadPayableInvoice(tx, invoiceId);
    const advance = await tx.payment.findUnique({ where: { id: data.advanceId }, include: { adjustments: true } });
    if (!advance || advance.kind !== "ADVANCE" || !advance.poId) throw notFound("Advance payment");
    if (!inv.poLinks.some((l) => l.poId === advance.poId)) throw badRequest("This advance was paid on a PO that is not linked to this invoice");
    const open = advanceBalance(advance);
    const amount = dec(data.amount);
    if (amount.gt(open.plus(AMOUNT_TOLERANCE))) throw badRequest(`Amount exceeds the unadjusted advance balance (${open.toFixed(2)})`);
    if (amount.gt(outstanding.plus(AMOUNT_TOLERANCE))) throw badRequest(`Amount exceeds the invoice outstanding (${outstanding.toFixed(2)})`);

    const payment = await tx.payment.create({
      data: {
        kind: "ADVANCE_ADJUSTMENT",
        invoiceId,
        advanceId: advance.id,
        amount: data.amount,
        paymentDate: data.adjustmentDate,
        referenceNumber: advance.referenceNumber,
        mode: advance.mode,
        remarks: data.remarks,
        createdById: actor.id,
      },
    });
    const result = await recompute(tx, invoiceId);
    await audit(tx, {
      userId: actor.id,
      action: "ADVANCE_ADJUSTED",
      entityType: "INVOICE",
      entityId: invoiceId,
      projectId: inv.projectId,
      before: { paymentStatus: inv.paymentStatus, paid, advanceOpenBalance: open },
      after: { payment, paymentStatus: result.status, paid: result.paid, advanceOpenBalance: open.minus(amount) },
    });
    return { payment, ...result };
  });
}

/** Advances on the invoice's linked POs that still have an open balance. */
export async function availableAdvances(invoiceId: string) {
  const links = await prisma.invoicePoMapping.findMany({ where: { invoiceId }, select: { poId: true } });
  const advances = await prisma.payment.findMany({
    where: { kind: "ADVANCE", poId: { in: links.map((l) => l.poId) } },
    include: { adjustments: true, po: { select: { poNumber: true } } },
    orderBy: { paymentDate: "asc" },
  });
  return advances.map((a) => ({ ...a, balance: advanceBalance(a) })).filter((a) => a.balance.gt(0));
}

// ---------------------------------------------------------------- reversal / hold

/** Reverse any payment row. Advances can only be reversed once their adjustments are reversed. */
export async function deletePayment(paymentId: string, reason: string | null, actor: ActorRef) {
  if (!reason) throw badRequest("A reason is required to reverse a payment");
  return prisma.$transaction(async (tx) => {
    const p = await tx.payment.findUnique({ where: { id: paymentId }, include: { invoice: true, po: true, adjustments: true } });
    if (!p) throw notFound("Payment");
    if (p.adjustments.length > 0) throw conflict("Part of this advance has been adjusted against invoices. Reverse those adjustments first.");
    await tx.payment.delete({ where: { id: paymentId } });
    const result = p.invoiceId ? await recompute(tx, p.invoiceId) : null;
    const isAdvance = p.kind === "ADVANCE";
    await audit(tx, {
      userId: actor.id,
      action: isAdvance ? "ADVANCE_PAYMENT_REVERSED" : p.kind === "ADVANCE_ADJUSTMENT" ? "ADVANCE_ADJUSTMENT_REVERSED" : "PAYMENT_REVERSED",
      entityType: isAdvance ? "PO" : "INVOICE",
      entityId: (isAdvance ? p.poId : p.invoiceId) ?? p.id,
      projectId: (isAdvance ? p.po?.projectId : p.invoice?.projectId) ?? null,
      before: p,
      after: { reason, ...result },
    });
    return result ?? { reversed: true };
  });
}

export async function setPaymentHold(invoiceId: string, onHold: boolean, remarks: string | null, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const inv = await tx.taxInvoice.findUnique({ where: { id: invoiceId }, include: { payments: true } });
    if (!inv) throw notFound("Invoice");
    if (inv.approvalStatus !== "APPROVED") throw badRequest("Only approved invoices have a payment status to hold");
    const paid = sum(inv.payments.map((p) => p.amount));
    const status = derivePaymentStatus(dec(inv.totalAmount), paid, onHold);
    await tx.taxInvoice.update({ where: { id: invoiceId }, data: { paymentStatus: status } });
    await audit(tx, { userId: actor.id, action: onHold ? "PAYMENT_ON_HOLD" : "PAYMENT_HOLD_RELEASED", entityType: "INVOICE", entityId: invoiceId, projectId: inv.projectId, before: { paymentStatus: inv.paymentStatus }, after: { paymentStatus: status, remarks } });
    return status;
  });
}

// ---------------------------------------------------------------- listings

/** Approved invoices with payment info - the Payments page. */
export async function listPayables(where: Prisma.TaxInvoiceWhereInput = {}) {
  const invoices = await prisma.taxInvoice.findMany({
    where: { approvalStatus: "APPROVED", ...where },
    include: { project: { include: { store: true } }, payments: { orderBy: { paymentDate: "desc" } } },
    orderBy: { approvalDate: "asc" },
  });
  return invoices.map((inv) => {
    const paid = sum(inv.payments.map((p) => p.amount));
    return { ...inv, paid, outstanding: dec(inv.totalAmount).minus(paid), lastPayment: inv.payments[0] ?? null };
  });
}

/** Advances paid against POs, with adjusted / open balances. */
export async function listAdvances(poWhere: Prisma.PurchaseOrderWhereInput = {}) {
  const advances = await prisma.payment.findMany({
    where: { kind: "ADVANCE", po: poWhere },
    include: {
      po: { include: { project: { include: { store: true } } } },
      adjustments: { include: { invoice: { select: { id: true, invoiceNumber: true } } } },
      createdBy: { select: { name: true } },
    },
    orderBy: { paymentDate: "desc" },
  });
  return advances.map((a) => {
    const adjusted = sum(a.adjustments.map((x) => x.amount));
    return { ...a, adjusted, balance: dec(a.amount).minus(adjusted) };
  });
}
