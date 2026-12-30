/**
 * PO advance payments (docs/CLARIFICATIONS.md #20): advance against an approved PO,
 * adjusted later against the tax invoice. Payments never change CAPEX.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { projectCapex } from "@/services/capex";
import { createInvoice, invoiceAction } from "@/services/invoices";
import { addAdvance, addPayment, adjustAdvance, availableAdvances, deletePayment } from "@/services/payments";
import { createPi } from "@/services/pis";
import { createPo, poAction } from "@/services/pos";
import { createProject } from "@/services/projects";

const dt = (s: string) => new Date(s + "T00:00:00Z");
const noDates = { startDate: null, submissionDate: null, approvalDate: null, completionDate: null };
const pay = (amount: string, ref = "UTR") => ({ amount, paymentDate: dt("2026-09-10"), referenceNumber: ref, mode: "NEFT" as const, remarks: null });
let TEAM: { id: string; role: string };
let FIN: { id: string; role: string };
let projectId: string;
let poId: string;
let otherPoId: string;
let invoiceId: string;

beforeAll(async () => {
  const team = await prisma.user.create({ data: { email: "adv-t@x.com", name: "Team", role: "PROJECT_TEAM", passwordHash: "x" } });
  const fin = await prisma.user.create({ data: { email: "adv-f@x.com", name: "Fin", role: "FINANCE", passwordHash: "x" } });
  TEAM = { id: team.id, role: team.role };
  FIN = { id: fin.id, role: fin.role };
  const store = await prisma.store.create({ data: { code: "ADV01", name: "Advance Store" } });
  const cat = await prisma.category.create({ data: { name: "Civil (adv)" } });
  const sub = await prisma.subcategory.create({ data: { categoryId: cat.id, name: "Flooring" } });
  const p = await createProject({ name: "Advance Store", storeId: store.id, formatId: null, startDate: dt("2026-08-01"), description: null, budget: "500000", ownerId: null, status: "ONGOING", categoryIds: [cat.id] }, TEAM);
  projectId = p.id;
  const pc = await prisma.projectCategory.findFirstOrThrow({ where: { projectId } });
  const pi = await createPi({ projectId, projectCategoryId: pc.id, subcategoryId: sub.id, piNumber: "ADV-PI-1", piDate: dt("2026-08-02"), amount: "300000", description: null, ...noDates }, TEAM);
  poId = (await createPo({ piId: pi.id, poNumber: "ADV-PO-1", poDate: dt("2026-08-03"), vendorName: "Stone Works", amount: "100000", gstAmount: null, description: null, ...noDates }, TEAM)).po.id;
  otherPoId = (await createPo({ piId: pi.id, poNumber: "ADV-PO-2", poDate: dt("2026-08-03"), vendorName: "Stone Works", amount: "50000", gstAmount: null, description: null, ...noDates }, TEAM)).po.id;
});

describe("advance against PO", () => {
  it("is only allowed once the PO is approved", async () => {
    await expect(addAdvance(poId, pay("10000"), FIN)).rejects.toThrow(/approved PO/);
    for (const id of [poId, otherPoId]) {
      await poAction(id, { action: "SUBMIT", comment: null, date: null }, TEAM);
      await poAction(id, { action: "APPROVE", comment: null, date: null }, FIN);
    }
    const r = await addAdvance(poId, pay("60000", "ADV-UTR-1"), FIN);
    expect(r.advanced.toFixed(2)).toBe("60000.00");
  });

  it("cannot exceed the PO value in total", async () => {
    await expect(addAdvance(poId, pay("50000"), FIN)).rejects.toThrow(/cannot exceed the PO value/);
  });

  it("does not change CAPEX", async () => {
    expect((await projectCapex(projectId)).approved.toFixed(2)).toBe("0.00");
  });

  it("blocks cancelling the PO while an advance exists", async () => {
    await expect(poAction(poId, { action: "CANCEL", comment: "no longer needed", date: null }, TEAM)).rejects.toThrow(/Advance payments/);
  });
});

describe("adjusting the advance against the invoice", () => {
  it("counts the adjusted amount as paid on the invoice", async () => {
    const { invoice } = await createInvoice(
      { poIds: [poId], invoiceNumber: "ADV-INV-1", invoiceDate: dt("2026-09-01"), vendorName: "Stone Works", taxableAmount: "84745.76", gstAmount: "15254.24", totalAmount: "100000.00", remarks: null, ...noDates },
      TEAM,
    );
    invoiceId = invoice.id;
    const advance = (await availableAdvances(invoiceId))[0];
    // not yet approved
    await expect(adjustAdvance(invoiceId, { advanceId: advance.id, amount: "60000", adjustmentDate: dt("2026-09-15"), remarks: null }, FIN)).rejects.toThrow(/approved invoices/);
    await invoiceAction(invoiceId, { action: "SUBMIT", comment: null, date: null }, TEAM);
    await invoiceAction(invoiceId, { action: "APPROVE", comment: "ok", date: null }, FIN);

    await expect(adjustAdvance(invoiceId, { advanceId: advance.id, amount: "70000", adjustmentDate: dt("2026-09-15"), remarks: null }, FIN)).rejects.toThrow(/unadjusted advance balance/);
    const r = await adjustAdvance(invoiceId, { advanceId: advance.id, amount: "60000", adjustmentDate: dt("2026-09-15"), remarks: null }, FIN);
    expect(r.status).toBe("PARTIALLY_PAID");
    expect(r.paid.toFixed(2)).toBe("60000.00");
    expect(await availableAdvances(invoiceId)).toHaveLength(0);

    const final = await addPayment(invoiceId, pay("40000", "UTR-BAL"), FIN);
    expect(final.status).toBe("PAID");
    expect((await projectCapex(projectId)).approved.toFixed(2)).toBe("100000.00"); // invoice approval only
  });

  it("rejects an advance from a PO that is not linked to the invoice", async () => {
    const other = await addAdvance(otherPoId, pay("5000", "ADV-UTR-2"), FIN);
    await expect(adjustAdvance(invoiceId, { advanceId: other.payment.id, amount: "1", adjustmentDate: dt("2026-09-15"), remarks: null }, FIN)).rejects.toThrow(/not linked/);
  });

  it("protects reversals: advance with adjustments cannot be reversed; invoice approval cannot be revoked", async () => {
    const advance = await prisma.payment.findFirstOrThrow({ where: { kind: "ADVANCE", poId } });
    await expect(deletePayment(advance.id, "mistake", FIN)).rejects.toThrow(/Reverse those adjustments first/);
    await expect(invoiceAction(invoiceId, { action: "REVOKE", comment: "x", date: null }, FIN)).rejects.toThrow(/Reverse the payments/);

    const adj = await prisma.payment.findFirstOrThrow({ where: { kind: "ADVANCE_ADJUSTMENT", invoiceId } });
    const r = await deletePayment(adj.id, "wrong advance", FIN);
    expect(r).toMatchObject({ status: "PARTIALLY_PAID" });
    expect((await availableAdvances(invoiceId))[0].balance.toFixed(2)).toBe("60000.00");
    expect(await prisma.auditLog.count({ where: { action: { in: ["ADVANCE_PAYMENT_RECORDED", "ADVANCE_ADJUSTED", "ADVANCE_ADJUSTMENT_REVERSED"] } } })).toBeGreaterThanOrEqual(3);
  });
});
