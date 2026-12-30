/**
 * CAPEX calculation - the core business rule (PRD §8):
 *   Approved Project CAPEX = Σ amount of invoices with approvalStatus = APPROVED.
 *
 * - Computed in the database (groupBy/_sum) on every read, so it is always "live":
 *   approving / revoking an invoice changes the result immediately, with no cached
 *   totals that can drift.
 * - Each invoice carries projectId / category / subcategory exactly once, so an
 *   invoice linked to several POs is never counted twice.
 * - Payment status is NOT considered (PRD §11).
 * - "Amount" is the invoice total (incl. GST) or taxable value depending on the
 *   admin setting capex.basis (pending business confirmation, CLARIFICATIONS #3).
 */
import { Prisma } from "@prisma/client";
import { prisma, type Tx } from "@/lib/db";
import { dec, ZERO } from "@/lib/money";
import type { CapexBasis } from "@/lib/constants";
import { getCapexBasis } from "./settings";

/** Statuses counted as "pending CAPEX" (in the pipeline, not yet approved or rejected). */
export const PENDING_CAPEX_STATUSES = ["DRAFT", "SUBMITTED", "DISPUTED"];

export function invoiceCapexValue(
  inv: { taxableAmount: Prisma.Decimal | string | number; totalAmount: Prisma.Decimal | string | number },
  basis: CapexBasis,
): Prisma.Decimal {
  return basis === "TAXABLE" ? dec(inv.taxableAmount) : dec(inv.totalAmount);
}

export function contributesToCapex(approvalStatus: string): boolean {
  return approvalStatus === "APPROVED";
}

type SumRow = { _sum: { taxableAmount: Prisma.Decimal | null; totalAmount: Prisma.Decimal | null } };
function pick(row: SumRow | undefined, basis: CapexBasis) {
  if (!row) return ZERO;
  return dec(basis === "TAXABLE" ? row._sum.taxableAmount : row._sum.totalAmount);
}

export interface CapexSummary {
  approved: Prisma.Decimal;
  pending: Prisma.Decimal;
  rejected: Prisma.Decimal;
  basis: CapexBasis;
}

/** Approved / pending CAPEX for a set of projects (all projects if ids omitted). */
export async function capexByProject(projectIds?: string[], db: Tx = prisma) {
  const basis = await getCapexBasis(db);
  const rows = await db.taxInvoice.groupBy({
    by: ["projectId", "approvalStatus"],
    where: projectIds ? { projectId: { in: projectIds } } : undefined,
    _sum: { taxableAmount: true, totalAmount: true },
  });
  const result = new Map<string, CapexSummary>();
  for (const r of rows) {
    const cur = result.get(r.projectId) ?? { approved: ZERO, pending: ZERO, rejected: ZERO, basis };
    const v = pick(r, basis);
    if (contributesToCapex(r.approvalStatus)) cur.approved = cur.approved.plus(v);
    else if (PENDING_CAPEX_STATUSES.includes(r.approvalStatus)) cur.pending = cur.pending.plus(v);
    else if (r.approvalStatus === "REJECTED") cur.rejected = cur.rejected.plus(v);
    result.set(r.projectId, cur);
  }
  return { basis, byProject: result };
}

export async function projectCapex(projectId: string, db: Tx = prisma): Promise<CapexSummary> {
  const { basis, byProject } = await capexByProject([projectId], db);
  return byProject.get(projectId) ?? { approved: ZERO, pending: ZERO, rejected: ZERO, basis };
}

/** Category- and subcategory-level approved/pending CAPEX for one project. */
export async function capexBreakdown(projectId: string, db: Tx = prisma) {
  const basis = await getCapexBasis(db);
  const rows = await db.taxInvoice.groupBy({
    by: ["projectCategoryId", "subcategoryId", "approvalStatus"],
    where: { projectId },
    _sum: { taxableAmount: true, totalAmount: true },
  });
  const byCategory = new Map<string, { approved: Prisma.Decimal; pending: Prisma.Decimal }>();
  const bySubcategory = new Map<string, { approved: Prisma.Decimal; pending: Prisma.Decimal }>();
  for (const r of rows) {
    const v = pick(r, basis);
    for (const [map, key] of [
      [byCategory, r.projectCategoryId],
      [bySubcategory, `${r.projectCategoryId}:${r.subcategoryId}`],
    ] as const) {
      const cur = map.get(key) ?? { approved: ZERO, pending: ZERO };
      if (contributesToCapex(r.approvalStatus)) cur.approved = cur.approved.plus(v);
      else if (PENDING_CAPEX_STATUSES.includes(r.approvalStatus)) cur.pending = cur.pending.plus(v);
      map.set(key, cur);
    }
  }
  return { basis, byCategory, bySubcategory };
}
