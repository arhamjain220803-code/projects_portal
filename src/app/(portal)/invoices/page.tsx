import Link from "next/link";
import { FilterBar } from "@/components/FilterBar";
import { Card, DateText, Empty, Money, PageHeader, StatusBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { parseFilters } from "@/lib/validation";
import { invoiceWhere } from "@/services/dashboard";
import { listInvoices } from "@/services/invoices";
import { filterOptions } from "@/services/lookups";

export const metadata = { title: "Tax Invoices" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const where = invoiceWhere(parseFilters(sp));
  if (sp.match === "unmatched") Object.assign(where, { matchStatus: { not: "MATCHED" }, approvalStatus: where.approvalStatus ?? { not: "REJECTED" } });
  const [invoices, options] = await Promise.all([listInvoices(where), filterOptions()]);

  return (
    <>
      <PageHeader
        title="Tax invoices"
        subtitle={sp.match === "unmatched" ? "Showing invoices not yet verified as matched" : "Only approved invoices contribute to project CAPEX"}
        actions={
          can(user.role, "txn:write") && (
            <Link href="/invoices/new" className="btn-primary">
              + Upload invoice
            </Link>
          )
        }
      />
      <FilterBar options={options} show={["search", "storeId", "categoryId", "subcategoryId", "approvalStatus", "paymentStatus"]} />
      <Card pad={false}>
        {invoices.length === 0 ? (
          <div className="p-5">
            <Empty>No invoices found.</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Store / Project</th>
                  <th>Vendor</th>
                  <th>PO(s)</th>
                  <th>Invoice date</th>
                  <th className="num">Net value</th>
                  <th>Submitted</th>
                  <th>Match</th>
                  <th>Approval</th>
                  <th>Payment</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link className="link" href={`/invoices/${i.id}`}>
                        {i.invoiceNumber}
                      </Link>
                    </td>
                    <td>
                      {i.project.store.name}
                      <div className="text-xs text-slate-500">
                        {i.projectCategory.category.name} / {i.subcategory.name}
                      </div>
                    </td>
                    <td>{i.vendorName}</td>
                    <td className="text-xs">{i.poLinks.map((l) => l.po.poNumber).join(", ")}</td>
                    <td>
                      <DateText value={i.invoiceDate} />
                    </td>
                    <td className="num font-medium">
                      <Money value={i.totalAmount.toString()} />
                    </td>
                    <td>
                      <DateText value={i.submissionDate} />
                    </td>
                    <td>
                      <StatusBadge status={i.matchStatus} />
                    </td>
                    <td>
                      <StatusBadge status={i.approvalStatus} />
                    </td>
                    <td>{i.approvalStatus === "APPROVED" ? <StatusBadge status={i.paymentStatus} /> : <span className="text-xs text-slate-400">n/a</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
