import { apiHandler } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { badRequest } from "@/lib/errors";
import { projectSummaryPdf, toCsv, toXlsx } from "@/lib/export";
import { formatINR } from "@/lib/money";
import { parseFilters } from "@/lib/validation";
import { getDashboard } from "@/services/dashboard";
import { PROJECT_COLUMNS, projectReport, TRANSACTION_COLUMNS, transactionReport } from "@/services/reports";

const MIME = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
} as const;

/** GET /api/reports/projects|transactions?format=xlsx|csv|pdf&<filters> */
export const GET = apiHandler("report:export", async (req, user, { type }) => {
  const sp = req.nextUrl.searchParams;
  const format = (sp.get("format") ?? "xlsx") as keyof typeof MIME;
  if (!MIME[format]) throw badRequest("format must be xlsx, csv or pdf");
  if (type !== "projects" && type !== "transactions") throw badRequest("Unknown report");
  const filters = parseFilters(sp);
  const stamp = new Date().toISOString().slice(0, 10);
  const basisNote = (b: string) => `Approved CAPEX = sum of APPROVED invoices (${b === "TAXABLE" ? "taxable value, excl. GST" : "net value incl. GST"}). Generated ${new Date().toLocaleString("en-IN")} by ${user.name}.`;

  let body: Buffer | string;
  if (type === "projects") {
    const { rows, basis } = await projectReport(filters);
    if (format === "csv") body = toCsv(PROJECT_COLUMNS, rows);
    else if (format === "xlsx") body = await toXlsx([{ name: "Projects", columns: PROJECT_COLUMNS, rows, note: basisNote(basis) }]);
    else {
      const { kpis } = await getDashboard(filters);
      body = await projectSummaryPdf({
        title: "Project CAPEX Summary",
        subtitle: basisNote(basis),
        kpis: [
          ["Projects", String(kpis.totalProjects)],
          ["Budget", formatINR(kpis.totalBudget, "Rs. ")],
          ["PI Value", formatINR(kpis.totalPi, "Rs. ")],
          ["PO Value", formatINR(kpis.totalPo, "Rs. ")],
          ["Invoice Value", formatINR(kpis.totalInvoice, "Rs. ")],
          ["Approved CAPEX", formatINR(kpis.approvedCapex, "Rs. ")],
          ["Pending Approvals", String(kpis.pendingApprovals)],
        ],
        columns: PROJECT_COLUMNS.filter((c) => c.key !== "format"),
        rows,
      });
    }
  } else {
    if (format === "pdf") throw badRequest("PDF is available for the project summary report; use Excel or CSV for transactions");
    const { rows, basis } = await transactionReport(filters);
    body = format === "csv" ? toCsv(TRANSACTION_COLUMNS, rows) : await toXlsx([{ name: "Transactions", columns: TRANSACTION_COLUMNS, rows, note: basisNote(basis) }]);
  }

  await audit(prisma, { userId: user.id, action: "REPORT_EXPORTED", entityType: "REPORT", entityId: type, after: { format, filters } });
  const fileName = `${type}-report-${stamp}.${format}`;
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: { "Content-Type": MIME[format], "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" },
  });
});
