import Link from "next/link";
import { FilterBar } from "@/components/FilterBar";
import { Card, DateText, Empty, Money, PageHeader, StatusBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { parseFilters } from "@/lib/validation";
import { filterOptions } from "@/services/lookups";
import { listProjectsWithTotals } from "@/services/projects";

export const metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requirePageUser();
  const [{ rows }, options] = await Promise.all([listProjectsWithTotals(parseFilters(await searchParams)), filterOptions()]);

  return (
    <>
      <PageHeader
        title="Projects"
        subtitle="Every store project with live PI, PO, invoice and CAPEX totals"
        actions={
          can(user.role, "project:write") && (
            <Link href="/projects/new" className="btn-primary">
              + New Project
            </Link>
          )
        }
      />
      <FilterBar options={options} show={["search", "storeId", "status", "startFrom", "startTo", "categoryId"]} />
      <Card pad={false}>
        {rows.length === 0 ? (
          <div className="p-5">
            <Empty>No projects found.</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Store</th>
                  <th>Format</th>
                  <th>Start date</th>
                  <th>Owner</th>
                  <th className="num">Budget</th>
                  <th className="num">PI value</th>
                  <th className="num">PO value</th>
                  <th className="num">Invoiced</th>
                  <th className="num">Approved CAPEX</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <Link href={`/projects/${p.id}`} className="link">
                        {p.name}
                      </Link>
                    </td>
                    <td>
                      {p.store.name} <span className="text-xs text-slate-400">({p.store.code})</span>
                    </td>
                    <td>{p.format?.name ?? "—"}</td>
                    <td>
                      <DateText value={p.startDate} />
                    </td>
                    <td>{p.owner?.name ?? "—"}</td>
                    <td className="num">
                      <Money value={p.budget?.toString()} />
                    </td>
                    <td className="num">
                      <Money value={p.totals.pi.toString()} />
                    </td>
                    <td className="num">
                      <Money value={p.totals.po.toString()} />
                    </td>
                    <td className="num">
                      <Money value={p.totals.invoice.toString()} />
                    </td>
                    <td className="num font-medium text-emerald-700">
                      <Money value={p.totals.approvedCapex.toString()} />
                    </td>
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
