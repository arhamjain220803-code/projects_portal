import { prisma } from "@/lib/db";
import { STATUS_LABELS } from "@/lib/constants";
import { dec } from "@/lib/money";
import type { Filters } from "@/lib/validation";
import { invoiceCapexValue } from "./capex";
import { piWhere } from "./dashboard";
import { listProjectsWithTotals } from "./projects";
import { getCapexBasis } from "./settings";

export interface Column {
  key: string;
  header: string;
  type?: "money" | "date" | "text";
}

const d = (v: Date | null | undefined) => (v ? v.toISOString().slice(0, 10) : "");
const label = (s: string | null | undefined) => (s ? STATUS_LABELS[s] ?? s : "");

// ---------------------------------------------------------------- Project level (PRD §12.1)
export const PROJECT_COLUMNS: Column[] = [
  { key: "projectName", header: "Project Name" },
  { key: "storeName", header: "Store Name" },
  { key: "storeCode", header: "Store Code" },
  { key: "format", header: "Project Format" },
  { key: "startDate", header: "Project Start Date", type: "date" },
  { key: "status", header: "Project Status" },
  { key: "budget", header: "Total Project Budget", type: "money" },
  { key: "pi", header: "Total PI Amount", type: "money" },
  { key: "po", header: "Total PO Amount", type: "money" },
  { key: "invoice", header: "Total Invoice Amount", type: "money" },
  { key: "approvedCapex", header: "Total Approved CAPEX", type: "money" },
  { key: "pendingCapex", header: "Pending CAPEX", type: "money" },
];

export async function projectReport(f: Partial<Filters>) {
  const { rows, basis } = await listProjectsWithTotals(f);
  return {
    basis,
    rows: rows.map((p) => ({
      projectName: p.name,
      storeName: p.store.name,
      storeCode: p.store.code,
      format: p.format?.name ?? "",
      startDate: d(p.startDate),
      status: label(p.status),
      budget: p.budget ? Number(dec(p.budget).toFixed(2)) : null,
      pi: Number(p.totals.pi.toFixed(2)),
      po: Number(p.totals.po.toFixed(2)),
      invoice: Number(p.totals.invoice.toFixed(2)),
      approvedCapex: Number(p.totals.approvedCapex.toFixed(2)),
      pendingCapex: Number(p.totals.pendingCapex.toFixed(2)),
    })),
  };
}

// ---------------------------------------------------------------- Transaction level (PRD §12.2)
export const TRANSACTION_COLUMNS: Column[] = [
  { key: "storeName", header: "Store Name" },
  { key: "storeCode", header: "Store Code" },
  { key: "projectName", header: "Project Name" },
  { key: "category", header: "Category" },
  { key: "subcategory", header: "Subcategory" },
  { key: "piNumber", header: "PI Number" },
  { key: "piAmount", header: "PI Amount", type: "money" },
  { key: "piStatus", header: "PI Status" },
  { key: "piStart", header: "PI Start Date", type: "date" },
  { key: "piSubmission", header: "PI Submission Date", type: "date" },
  { key: "piApproval", header: "PI Approval Date", type: "date" },
  { key: "piCompletion", header: "PI Completion Date", type: "date" },
  { key: "poNumber", header: "PO Number" },
  { key: "vendor", header: "Vendor Name" },
  { key: "poAmount", header: "PO Amount", type: "money" },
  { key: "poStatus", header: "PO Status" },
  { key: "poStart", header: "PO Start Date", type: "date" },
  { key: "poSubmission", header: "PO Submission Date", type: "date" },
  { key: "poApproval", header: "PO Approval Date", type: "date" },
  { key: "poCompletion", header: "PO Completion Date", type: "date" },
  { key: "invoiceNumber", header: "Invoice Number" },
  { key: "invoiceDate", header: "Invoice Date", type: "date" },
  { key: "invoiceTaxable", header: "Invoice Taxable Amount", type: "money" },
  { key: "invoiceGst", header: "Invoice GST Amount", type: "money" },
  { key: "invoiceAmount", header: "Invoice Amount (Net Value)", type: "money" },
  { key: "invoiceStart", header: "Invoice Start Date", type: "date" },
  { key: "invoiceSubmission", header: "Invoice Submission Date", type: "date" },
  { key: "invoiceApproval", header: "Invoice Approval Date", type: "date" },
  { key: "invoiceCompletion", header: "Invoice Completion Date", type: "date" },
  { key: "invoiceApprovalStatus", header: "Invoice Approval Status" },
  { key: "approvedBy", header: "Approved By" },
  { key: "matchStatus", header: "Match Status" },
  { key: "paymentStatus", header: "Payment Status" },
  { key: "capexAmount", header: "Counted in Approved CAPEX", type: "money" },
  { key: "sharedInvoice", header: "Invoice Linked to Multiple POs" },
];

/**
 * One row per PI → PO → Invoice path. An invoice linked to several POs appears on each
 * path, but its CAPEX amount is reported on the first path only (flagged in the last
 * column) so summing the "Counted in Approved CAPEX" column never double-counts.
 */
export async function transactionReport(f: Partial<Filters>) {
  const basis = await getCapexBasis();
  const invoiceFilter = {
    ...(f.approvalStatus ? { approvalStatus: f.approvalStatus } : {}),
    ...(f.paymentStatus ? { paymentStatus: f.paymentStatus } : {}),
  };
  const hasInvoiceFilter = Object.keys(invoiceFilter).length > 0;

  const pis = await prisma.purchaseIndent.findMany({
    where: piWhere(f),
    include: {
      project: { include: { store: true } },
      projectCategory: { include: { category: true } },
      subcategory: true,
      pos: {
        include: {
          invoiceLinks: {
            where: hasInvoiceFilter ? { invoice: invoiceFilter } : undefined,
            include: { invoice: { include: { approvedBy: { select: { name: true } }, _count: { select: { poLinks: true } } } } },
          },
        },
        orderBy: { poDate: "asc" },
      },
    },
    orderBy: [{ project: { name: "asc" } }, { piDate: "asc" }],
  });

  const seenInvoices = new Set<string>();
  const rows: Record<string, unknown>[] = [];
  for (const pi of pis) {
    const base = {
      storeName: pi.project.store.name,
      storeCode: pi.project.store.code,
      projectName: pi.project.name,
      category: pi.projectCategory.category.name,
      subcategory: pi.subcategory.name,
      piNumber: pi.piNumber,
      piAmount: Number(dec(pi.amount).toFixed(2)),
      piStatus: label(pi.status),
      piStart: d(pi.startDate),
      piSubmission: d(pi.submissionDate),
      piApproval: d(pi.approvalDate),
      piCompletion: d(pi.completionDate),
    };
    if (pi.pos.length === 0) {
      if (!hasInvoiceFilter) rows.push(base);
      continue;
    }
    for (const po of pi.pos) {
      const poCols = {
        poNumber: po.poNumber,
        vendor: po.vendorName,
        poAmount: Number(dec(po.amount).toFixed(2)),
        poStatus: label(po.status),
        poStart: d(po.startDate),
        poSubmission: d(po.submissionDate),
        poApproval: d(po.approvalDate),
        poCompletion: d(po.completionDate),
      };
      if (po.invoiceLinks.length === 0) {
        if (!hasInvoiceFilter) rows.push({ ...base, ...poCols });
        continue;
      }
      for (const link of po.invoiceLinks) {
        const inv = link.invoice;
        const first = !seenInvoices.has(inv.id);
        seenInvoices.add(inv.id);
        rows.push({
          ...base,
          ...poCols,
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: d(inv.invoiceDate),
          invoiceTaxable: Number(dec(inv.taxableAmount).toFixed(2)),
          invoiceGst: Number(dec(inv.gstAmount).toFixed(2)),
          invoiceAmount: Number(dec(inv.totalAmount).toFixed(2)),
          invoiceStart: d(inv.startDate),
          invoiceSubmission: d(inv.submissionDate),
          invoiceApproval: d(inv.approvalDate),
          invoiceCompletion: d(inv.completionDate),
          invoiceApprovalStatus: label(inv.approvalStatus),
          approvedBy: inv.approvedBy?.name ?? "",
          matchStatus: label(inv.matchStatus),
          paymentStatus: inv.approvalStatus === "APPROVED" ? label(inv.paymentStatus) : "",
          capexAmount: first && inv.approvalStatus === "APPROVED" ? Number(invoiceCapexValue(inv, basis).toFixed(2)) : 0,
          sharedInvoice: inv._count.poLinks > 1 ? (first ? "Yes (CAPEX counted here)" : "Yes (counted on another row)") : "No",
        });
      }
    }
  }
  return { basis, rows };
}
