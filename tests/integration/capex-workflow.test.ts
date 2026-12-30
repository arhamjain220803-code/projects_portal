/**
 * End-to-end business rules through the real service layer + SQLite test database.
 * Covers PRD acceptance criteria 1-5, 7, 10-12, 15, 16.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { getDashboard } from "@/services/dashboard";
import { capexBreakdown, projectCapex } from "@/services/capex";
import { createInvoice, invoiceAction } from "@/services/invoices";
import { runMatch } from "@/services/matching";
import { addPayment, setPaymentHold } from "@/services/payments";
import { createPi, piAction } from "@/services/pis";
import { createPo } from "@/services/pos";
import { createProject } from "@/services/projects";
import { transactionReport } from "@/services/reports";

const dt = (s: string) => new Date(s + "T00:00:00Z");
const noDates = { startDate: null, submissionDate: null, approvalDate: null, completionDate: null };
let TEAM: { id: string; role: string };
let FIN: { id: string; role: string };
let projectId: string;
let pcElectrical: string;
let subWiring: string;
let subLighting: string;
let poA: string;
let poB: string;
let poOtherSub: string;

async function inv(num: string, total: number, poIds: string[], vendor = "Sparkline Electricals Pvt Ltd") {
  const taxable = Math.round((total / 1.18) * 100) / 100;
  return (await createInvoice({ poIds, invoiceNumber: num, invoiceDate: dt("2026-09-01"), vendorName: vendor, taxableAmount: taxable.toFixed(2), gstAmount: (total - taxable).toFixed(2), totalAmount: total.toFixed(2), remarks: null, ...noDates }, TEAM)).invoice;
}
async function approve(id: string) {
  await invoiceAction(id, { action: "SUBMIT", comment: null, date: null }, TEAM);
  return invoiceAction(id, { action: "APPROVE", comment: "verified", date: null }, FIN);
}

beforeAll(async () => {
  const team = await prisma.user.create({ data: { email: "t@x.com", name: "Team", role: "PROJECT_TEAM", passwordHash: "x" } });
  const fin = await prisma.user.create({ data: { email: "f@x.com", name: "Fin", role: "FINANCE", passwordHash: "x" } });
  TEAM = { id: team.id, role: team.role };
  FIN = { id: fin.id, role: fin.role };
  const store = await prisma.store.create({ data: { code: "PUN01", name: "Pune Store" } });
  const cat = await prisma.category.create({ data: { name: "Electrical" } });
  subWiring = (await prisma.subcategory.create({ data: { categoryId: cat.id, name: "Wiring" } })).id;
  subLighting = (await prisma.subcategory.create({ data: { categoryId: cat.id, name: "Lighting" } })).id;

  const p = await createProject({ name: "Pune Store", storeId: store.id, formatId: null, startDate: dt("2026-08-01"), description: null, budget: "500000", ownerId: null, status: "ONGOING", categoryIds: [cat.id] }, TEAM);
  projectId = p.id;
  pcElectrical = (await prisma.projectCategory.findFirstOrThrow({ where: { projectId } })).id;

  const pi = await createPi({ projectId, projectCategoryId: pcElectrical, subcategoryId: subWiring, piNumber: "PI-1", piDate: dt("2026-08-02"), amount: "500000", description: null, ...noDates }, TEAM);
  poA = (await createPo({ piId: pi.id, poNumber: "PO-A", poDate: dt("2026-08-03"), vendorName: "Sparkline Electricals", amount: "300000", gstAmount: null, description: null, ...noDates }, TEAM)).po.id;
  poB = (await createPo({ piId: pi.id, poNumber: "PO-B", poDate: dt("2026-08-03"), vendorName: "Sparkline Electricals", amount: "200000", gstAmount: null, description: null, ...noDates }, TEAM)).po.id;
  const pi2 = await createPi({ projectId, projectCategoryId: pcElectrical, subcategoryId: subLighting, piNumber: "PI-2", piDate: dt("2026-08-02"), amount: "50000", description: null, ...noDates }, TEAM);
  poOtherSub = (await createPo({ piId: pi2.id, poNumber: "PO-C", poDate: dt("2026-08-03"), vendorName: "Sparkline Electricals", amount: "50000", gstAmount: null, description: null, ...noDates }, TEAM)).po.id;
});

describe("hierarchy validation", () => {
  it("rejects a PI whose subcategory is not under the selected category", async () => {
    const other = await prisma.category.create({ data: { name: "HVAC" } });
    const sub = await prisma.subcategory.create({ data: { categoryId: other.id, name: "Ducting" } });
    await expect(
      createPi({ projectId, projectCategoryId: pcElectrical, subcategoryId: sub.id, piNumber: "PI-BAD", piDate: dt("2026-08-02"), amount: "1", description: null, ...noDates }, TEAM),
    ).rejects.toThrow(/Subcategory does not belong/);
  });

  it("records PI submission and approval dates independently", async () => {
    const pi = await prisma.purchaseIndent.findUniqueOrThrow({ where: { piNumber: "PI-1" } });
    await piAction(pi.id, { action: "SUBMIT", comment: null, date: dt("2026-08-04") }, TEAM);
    const approved = await piAction(pi.id, { action: "APPROVE", comment: null, date: dt("2026-08-06") }, FIN);
    expect(approved.submissionDate).toEqual(dt("2026-08-04"));
    expect(approved.approvalDate).toEqual(dt("2026-08-06"));
    expect(approved.approvedById).toBe(FIN.id);
  });
});

describe("CAPEX = approved invoices only (PRD §8.2 example)", () => {
  it("sums only approved invoices and updates live", async () => {
    const i1 = await inv("INV001", 100000, [poA]);
    const i2 = await inv("INV002", 50000, [poA]);
    const i3 = await inv("INV003", 75000, [poA]);
    const i4 = await inv("INV004", 25000, [poA]);

    expect((await projectCapex(projectId)).approved.toFixed(2)).toBe("0.00");

    await approve(i1.id);
    expect((await projectCapex(projectId)).approved.toFixed(2)).toBe("100000.00");

    await approve(i3.id);
    await invoiceAction(i2.id, { action: "SUBMIT", comment: null, date: null }, TEAM); // pending
    await invoiceAction(i4.id, { action: "SUBMIT", comment: null, date: null }, TEAM);
    await invoiceAction(i4.id, { action: "REJECT", comment: "wrong scope", date: null }, FIN);

    const c = await projectCapex(projectId);
    expect(c.approved.toFixed(2)).toBe("175000.00");
    expect(c.pending.toFixed(2)).toBe("50000.00");

    const bd = await capexBreakdown(projectId);
    expect(bd.byCategory.get(pcElectrical)?.approved.toFixed(2)).toBe("175000.00");
    expect(bd.bySubcategory.get(`${pcElectrical}:${subWiring}`)?.approved.toFixed(2)).toBe("175000.00");

    const dash = await getDashboard({});
    expect(dash.kpis.approvedCapex.toFixed(2)).toBe("175000.00");
    expect(dash.kpis.pendingApprovals).toBe(1);
  });

  it("revoking approval removes the invoice from CAPEX and writes an audit entry", async () => {
    const i3 = await prisma.taxInvoice.findFirstOrThrow({ where: { invoiceNumber: "INV003" } });
    await invoiceAction(i3.id, { action: "REVOKE", comment: "Quantity dispute", date: null }, FIN);
    expect((await projectCapex(projectId)).approved.toFixed(2)).toBe("100000.00");
    const log = await prisma.auditLog.findFirst({ where: { entityId: i3.id, action: "INVOICE_APPROVAL_REVOKED" } });
    expect(log).not.toBeNull();
    expect(JSON.parse(log!.after!).capexEffect).toBe("REMOVED_FROM_CAPEX");
  });

  it("does not double count an invoice linked to multiple POs", async () => {
    const before = (await projectCapex(projectId)).approved;
    const multi = await inv("INV-MULTI", 60000, [poA, poB]);
    await approve(multi.id);
    const after = (await projectCapex(projectId)).approved;
    expect(after.minus(before).toFixed(2)).toBe("60000.00");

    const report = await transactionReport({ projectId });
    const rows = report.rows.filter((r) => r.invoiceNumber === "INV-MULTI");
    expect(rows).toHaveLength(2); // appears on both PO paths
    expect(rows.reduce((a, r) => a + Number(r.capexAmount), 0)).toBe(60000); // …but counted once
  });

  it("rejects linking POs from different subcategories on one invoice", async () => {
    await expect(inv("INV-SPLIT", 1000, [poA, poOtherSub])).rejects.toThrow(/different categories\/subcategories/);
  });
});

describe("validation & duplicates", () => {
  it("prevents duplicate invoice processing for the same vendor", async () => {
    await expect(inv("inv001", 1000, [poB], "M/s Sparkline Electricals Private Limited")).rejects.toThrow(/Duplicate invoice/);
  });

  it("requires net value = taxable + GST", async () => {
    await expect(
      createInvoice({ poIds: [poB], invoiceNumber: "BAD-TOT", invoiceDate: dt("2026-09-01"), vendorName: "Sparkline", taxableAmount: "1000", gstAmount: "180", totalAmount: "1500", remarks: null, ...noDates }, TEAM),
    ).rejects.toThrow(/must equal taxable amount \+ GST/);
  });

  it("only Finance/Admin can approve", async () => {
    const i = await inv("INV-PERM", 1000, [poB]);
    await invoiceAction(i.id, { action: "SUBMIT", comment: null, date: null }, TEAM);
    await expect(invoiceAction(i.id, { action: "APPROVE", comment: "x", date: null }, TEAM)).rejects.toThrow(/permission/);
  });

  it("requires a justification to approve an unmatched invoice", async () => {
    const i = await prisma.taxInvoice.findFirstOrThrow({ where: { invoiceNumber: "INV-PERM" } });
    await expect(invoiceAction(i.id, { action: "APPROVE", comment: null, date: null }, FIN)).rejects.toThrow(/comment/);
  });
});

describe("matching never approves", () => {
  it("rule-based match updates matchStatus only", async () => {
    const i = await inv("INV-MATCH", 20000, [poB]);
    const r = await runMatch(i.id, TEAM);
    expect(r.aiEnabled).toBe(false);
    const after = await prisma.taxInvoice.findUniqueOrThrow({ where: { id: i.id } });
    expect(after.approvalStatus).toBe("DRAFT");
    expect(after.matchStatus).toBe(r.status);
    expect(await prisma.aiExtraction.count({ where: { invoiceId: i.id } })).toBe(1); // kept for audit
  });
});

describe("payments are independent of CAPEX", () => {
  it("tracks partial/full payment and blocks overpayment & unapproved invoices", async () => {
    const i1 = await prisma.taxInvoice.findFirstOrThrow({ where: { invoiceNumber: "INV001" } });
    const capexBefore = (await projectCapex(projectId)).approved.toFixed(2);

    let r = await addPayment(i1.id, { amount: "40000", paymentDate: dt("2026-10-01"), referenceNumber: "UTR1", mode: "NEFT", remarks: null }, FIN);
    expect(r.status).toBe("PARTIALLY_PAID");
    await expect(addPayment(i1.id, { amount: "70000", paymentDate: dt("2026-10-02"), referenceNumber: "UTR2", mode: "NEFT", remarks: null }, FIN)).rejects.toThrow(/exceeds the outstanding/);
    r = await addPayment(i1.id, { amount: "60000", paymentDate: dt("2026-10-02"), referenceNumber: "UTR2", mode: "NEFT", remarks: null }, FIN);
    expect(r.status).toBe("PAID");
    expect((await projectCapex(projectId)).approved.toFixed(2)).toBe(capexBefore);

    const pending = await prisma.taxInvoice.findFirstOrThrow({ where: { invoiceNumber: "INV002" } });
    await expect(addPayment(pending.id, { amount: "1", paymentDate: dt("2026-10-02"), referenceNumber: "X", mode: "NEFT", remarks: null }, FIN)).rejects.toThrow(/approved invoices/);
  });

  it("blocks revoking approval once payments exist", async () => {
    const i1 = await prisma.taxInvoice.findFirstOrThrow({ where: { invoiceNumber: "INV001" } });
    await expect(invoiceAction(i1.id, { action: "REVOKE", comment: "x", date: null }, FIN)).rejects.toThrow(/Reverse the payments/);
  });

  it("supports on-hold", async () => {
    const multi = await prisma.taxInvoice.findFirstOrThrow({ where: { invoiceNumber: "INV-MULTI" } });
    expect(await setPaymentHold(multi.id, true, "GRN pending", FIN)).toBe("ON_HOLD");
    expect(await setPaymentHold(multi.id, false, null, FIN)).toBe("PENDING");
  });
});

describe("audit trail", () => {
  it("logs approvals against the acting user", async () => {
    const n = await prisma.auditLog.count({ where: { action: "INVOICE_APPROVE", userId: FIN.id } });
    expect(n).toBeGreaterThanOrEqual(3);
    const approvals = await prisma.approval.count({ where: { entityType: "INVOICE", action: "APPROVE" } });
    expect(approvals).toBeGreaterThanOrEqual(3);
  });
});
