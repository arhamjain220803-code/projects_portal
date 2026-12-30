import Link from "next/link";
import { FilterBar } from "@/components/FilterBar";
import { Card, DateText, Empty, Money, PageHeader, StatusBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { parseFilters } from "@/lib/validation";
import { poWhere } from "@/services/dashboard";
import { filterOptions } from "@/services/lookups";
import { listPos } from "@/services/pos";

export const metadata = { title: "Purchase Orders" };

export default async function PosPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requirePageUser();
  const [pos, options] = await Promise.all([listPos(poWhere(parseFilters(await searchParams))), filterOptions()]);
  return (
    <>
      <PageHeader
        title="Purchase orders (PO)"
        actions={
          can(user.role, "txn:write") && (
            <Link href="/pos/new" className="btn-primary">
              + New PO
            </Link>
          )
        }
      />
      <FilterBar options={options} show={["search", "storeId", "categoryId", "subcategoryId"]} />
      <Card pad={false}>
        {pos.length === 0 ? (
          <div className="p-5">
            <Empty>No POs found.</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>PO number</th>
                  <th>PI</th>
                  <th>Store / Project</th>
                  <th>Vendor</th>
                  <th>Category / Subcategory</th>
                  <th>PO date</th>
                  <th className="num">Amount</th>
                  <th>Submitted</th>
                  <th>Approved</th>
                  <th className="num">Invoices</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {pos.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link className="link" href={`/pos/${p.id}`}>
                        {p.poNumber}
                      </Link>
                    </td>
                    <td>
                      <Link className="link" href={`/pis/${p.piId}`}>
                        {p.pi.piNumber}
                      </Link>
                    </td>
                    <td>
                      {p.project.store.name}
                      <div className="text-xs text-slate-500">{p.project.name}</div>
                    </td>
                    <td>{p.vendorName}</td>
                    <td>
                      {p.pi.projectCategory.category.name} / {p.pi.subcategory.name}
                    </td>
                    <td>
                      <DateText value={p.poDate} />
                    </td>
                    <td className="num">
                      <Money value={p.amount.toString()} />
                    </td>
                    <td>
                      <DateText value={p.submissionDate} />
                    </td>
                    <td>
                      <DateText value={p.approvalDate} />
                    </td>
                    <td className="num">{p._count.invoiceLinks}</td>
                    <td>
                      <StatusBadge status={p.status} />
                    </td>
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
