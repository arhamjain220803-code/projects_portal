import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { dec, ZERO } from "@/lib/money";
import type { Filters } from "@/lib/validation";
import { capexByProject } from "./capex";
import { getCapexBasis } from "./settings";
import { INACTIVE_DOC_STATUSES, listProjectsWithTotals, projectWhere } from "./projects";

/** Transaction-level where clauses derived from dashboard filters. */
export function invoiceWhere(f: Partial<Filters>): Prisma.TaxInvoiceWhereInput {
  const where: Prisma.TaxInvoiceWhereInput = { project: projectWhere({ ...f, categoryId: null }) };
  if (f.categoryId) where.projectCategory = { categoryId: f.categoryId };
  if (f.subcategoryId) where.subcategoryId = f.subcategoryId;
  if (f.approvalStatus) where.approvalStatus = f.approvalStatus;
  if (f.paymentStatus) where.paymentStatus = f.paymentStatus;
  return where;
}

export function piWhere(f: Partial<Filters>): Prisma.PurchaseIndentWhereInput {
  const where: Prisma.PurchaseIndentWhereInput = { project: projectWhere({ ...f, categoryId: null }) };
  if (f.categoryId) where.projectCategory = { categoryId: f.categoryId };
  if (f.subcategoryId) where.subcategoryId = f.subcategoryId;
  return where;
}

export function poWhere(f: Partial<Filters>): Prisma.PurchaseOrderWhereInput {
  const pi: Prisma.PurchaseIndentWhereInput = {};
  if (f.categoryId) pi.projectCategory = { categoryId: f.categoryId };
  if (f.subcategoryId) pi.subcategoryId = f.subcategoryId;
  return { project: projectWhere({ ...f, categoryId: null }), ...(Object.keys(pi).length ? { pi } : {}) };
}

export async function getDashboard(f: Partial<Filters>) {
  const basis = await getCapexBasis();
  const pWhere = projectWhere(f);
  const iWhere = invoiceWhere(f);
  const capexField = basis === "TAXABLE" ? "taxableAmount" : "totalAmount";

  const [projectCounts, budget, pi, po, inv, approved, pendingApprovals, pendingPayments, unmatched, submitted, byCategory] = await Promise.all([
    prisma.project.groupBy({ by: ["status"], where: pWhere, _count: { _all: true } }),
    prisma.project.aggregate({ where: pWhere, _sum: { budget: true } }),
    prisma.purchaseIndent.aggregate({ where: { ...piWhere(f), status: { notIn: INACTIVE_DOC_STATUSES } }, _sum: { amount: true } }),
    prisma.purchaseOrder.aggregate({ where: { ...poWhere(f), status: { notIn: INACTIVE_DOC_STATUSES } }, _sum: { amount: true } }),
    prisma.taxInvoice.aggregate({ where: { AND: [iWhere, { approvalStatus: { not: "REJECTED" } }] }, _sum: { totalAmount: true } }),
    prisma.taxInvoice.aggregate({ where: { AND: [iWhere, { approvalStatus: "APPROVED" }] }, _sum: { taxableAmount: true, totalAmount: true } }),
    prisma.taxInvoice.count({ where: { AND: [iWhere, { approvalStatus: "SUBMITTED" }] } }),
    prisma.taxInvoice.count({ where: { AND: [iWhere, { approvalStatus: "APPROVED", paymentStatus: { not: "PAID" } }] } }),
    prisma.taxInvoice.count({ where: { AND: [iWhere, { approvalStatus: { not: "REJECTED" }, matchStatus: { not: "MATCHED" } }] } }),
    prisma.taxInvoice.findMany({ where: { AND: [iWhere, { approvalStatus: "SUBMITTED" }] }, select: { submissionDate: true, createdAt: true } }),
    prisma.taxInvoice.groupBy({ by: ["projectCategoryId"], where: { AND: [iWhere, { approvalStatus: "APPROVED" }] }, _sum: { taxableAmount: true, totalAmount: true } }),
  ]);

  const count = (s?: string) => projectCounts.filter((r) => !s || r.status === s).reduce((a, r) => a + r._count._all, 0);

  // Pending-approval ageing buckets (days since submission).
  const now = Date.now();
  const ageing = { "0-7 days": 0, "8-15 days": 0, "16-30 days": 0, "30+ days": 0 };
  for (const s of submitted) {
    const days = Math.floor((now - (s.submissionDate ?? s.createdAt).getTime()) / 86_400_000);
    if (days <= 7) ageing["0-7 days"]++;
    else if (days <= 15) ageing["8-15 days"]++;
    else if (days <= 30) ageing["16-30 days"]++;
    else ageing["30+ days"]++;
  }

  // Category-wise approved CAPEX (category names resolved from project categories).
  const pcs = await prisma.projectCategory.findMany({ where: { id: { in: byCategory.map((r) => r.projectCategoryId) } }, include: { category: true } });
  const catTotals = new Map<string, { name: string; amount: Prisma.Decimal }>();
  for (const r of byCategory) {
    const pc = pcs.find((p) => p.id === r.projectCategoryId);
    if (!pc) continue;
    const cur = catTotals.get(pc.categoryId) ?? { name: pc.category.name, amount: ZERO };
    cur.amount = cur.amount.plus(dec(r._sum[capexField]));
    catTotals.set(pc.categoryId, cur);
  }

  const { rows } = await listProjectsWithTotals(f);
  // When transaction filters are active, project-row CAPEX should reflect them too.
  if (f.categoryId || f.subcategoryId) {
    const filtered = await prisma.taxInvoice.groupBy({ by: ["projectId", "approvalStatus"], where: iWhere, _sum: { taxableAmount: true, totalAmount: true } });
    for (const row of rows) {
      const mine = filtered.filter((x) => x.projectId === row.id);
      row.totals.approvedCapex = mine.filter((x) => x.approvalStatus === "APPROVED").reduce((a, x) => a.plus(dec(x._sum[capexField])), ZERO);
      row.totals.pendingCapex = mine.filter((x) => ["DRAFT", "SUBMITTED", "DISPUTED"].includes(x.approvalStatus)).reduce((a, x) => a.plus(dec(x._sum[capexField])), ZERO);
    }
  }

  return {
    basis,
    kpis: {
      totalProjects: count(),
      ongoingProjects: count("ONGOING"),
      completedProjects: count("COMPLETED"),
      totalBudget: dec(budget._sum.budget),
      totalPi: dec(pi._sum.amount),
      totalPo: dec(po._sum.amount),
      totalInvoice: dec(inv._sum.totalAmount),
      approvedCapex: dec(approved._sum[capexField]),
      pendingApprovals,
      pendingPayments,
      unmatched,
    },
    ageing,
    categoryCapex: [...catTotals.values()].sort((a, b) => b.amount.comparedTo(a.amount)),
    projects: rows,
  };
}

export { capexByProject };
