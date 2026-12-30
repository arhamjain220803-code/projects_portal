import Link from "next/link";
import { FilterBar } from "@/components/FilterBar";
import { Card, DateText, Empty, Money, PageHeader, StatusBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { parseFilters } from "@/lib/validation";
import { piWhere } from "@/services/dashboard";
import { filterOptions } from "@/services/lookups";
import { listPis } from "@/services/pis";

export const metadata = { title: "Purchase Indents" };

export default async function PisPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requirePageUser();
  const [pis, options] = await Promise.all([listPis(piWhere(parseFilters(await searchParams))), filterOptions()]);
  return (
    <>
      <PageHeader
        title="Purchase indents (PI)"
        actions={
          can(user.role, "txn:write") && (
            <Link href="/pis/new" className="btn-primary">
              + New PI
            </Link>
          )
        }
      />
      <FilterBar options={options} show={["search", "storeId", "status", "categoryId", "subcategoryId"]} />
      <Card pad={false}>
        {pis.length === 0 ? (
          <div className="p-5">
            <Empty>No PIs found.</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>PI number</th>
                  <th>Store / Project</th>
                  <th>Category / Subcategory</th>
                  <th>PI date</th>
                  <th className="num">Amount</th>
                  <th>Submitted</th>
                  <th>Approved</th>
                  <th>Completed</th>
                  <th className="num">POs</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {pis.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link className="link" href={`/pis/${p.id}`}>
                        {p.piNumber}
                      </Link>
                    </td>
                    <td>
                      {p.project.store.name}
                      <div className="text-xs text-slate-500">{p.project.name}</div>
                    </td>
                    <td>
                      {p.projectCategory.category.name} / {p.subcategory.name}
                    </td>
                    <td>
                      <DateText value={p.piDate} />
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
                    <td>
                      <DateText value={p.completionDate} />
                    </td>
                    <td className="num">{p._count.pos}</td>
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
