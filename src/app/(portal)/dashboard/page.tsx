import Link from "next/link";
import { FilterBar } from "@/components/FilterBar";
import { Card, DateText, Empty, KpiCard, Money, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { fmtMoney } from "@/lib/format";
import { can } from "@/lib/permissions";
import { parseFilters } from "@/lib/validation";
import { getDashboard } from "@/services/dashboard";
import { filterOptions } from "@/services/lookups";

export const metadata = { title: "Dashboard" };

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const filters = parseFilters(sp);
  const [data, options] = await Promise.all([getDashboard(filters), filterOptions()]);
  const k = data.kpis;
  const qs = new URLSearchParams(sp).toString();
  const maxCat = Math.max(1, ...data.categoryCapex.map((c) => Number(c.amount)));

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={`Live view across all store projects · Approved CAPEX counts approved invoices only (${data.basis === "TAXABLE" ? "taxable value" : "incl. GST"})`}
        actions={
          <>
            {can(user.role, "project:write") && (
              <Link href="/projects/new" className="btn-primary">
                + New Project
              </Link>
            )}
            {can(user.role, "report:export") && (
              <a href={`/api/reports/projects?format=pdf&${qs}`} className="btn-secondary">
                ⇩ PDF summary
              </a>
            )}
          </>
        }
      />

      <FilterBar options={options} show={["storeId", "status", "startFrom", "startTo", "categoryId", "subcategoryId", "approvalStatus", "paymentStatus"]} />

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Total Projects" value={k.totalProjects} hint={`${k.ongoingProjects} ongoing · ${k.completedProjects} completed`} href="/projects" />
        <KpiCard label="Ongoing" value={k.ongoingProjects} tone="blue" href="/projects?status=ONGOING" />
        <KpiCard label="Completed" value={k.completedProjects} tone="green" href="/projects?status=COMPLETED" />
        <KpiCard label="Project Budget" value={fmtMoney(k.totalBudget.toString(), { compact: true })} hint={fmtMoney(k.totalBudget.toString())} />
        <KpiCard label="Total PI Value" value={fmtMoney(k.totalPi.toString(), { compact: true })} hint={fmtMoney(k.totalPi.toString())} href="/pis" />
        <KpiCard label="Total PO Value" value={fmtMoney(k.totalPo.toString(), { compact: true })} hint={fmtMoney(k.totalPo.toString())} href="/pos" />
        <KpiCard label="Total Invoice Value" value={fmtMoney(k.totalInvoice.toString(), { compact: true })} hint="Excludes rejected" href="/invoices" />
        <KpiCard label="Approved CAPEX" value={fmtMoney(k.approvedCapex.toString(), { compact: true })} hint={fmtMoney(k.approvedCapex.toString())} tone="green" href="/invoices?approvalStatus=APPROVED" />
        <KpiCard label="Pending Approvals" value={k.pendingApprovals} tone="yellow" href="/approvals" />
        <KpiCard label="Pending Payments" value={k.pendingPayments} tone="yellow" href="/payments" />
        <KpiCard label="Unmatched Invoices" value={k.unmatched} tone={k.unmatched > 0 ? "red" : "green"} hint="Not yet verified as matched" href="/invoices?match=unmatched" />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Card title="Project summary" className="xl:col-span-2" pad={false}>
          {data.projects.length === 0 ? (
            <div className="p-5">
              <Empty>No projects match these filters.</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Store / Project</th>
                    <th>Start date</th>
                    <th className="num">Budget</th>
                    <th className="num">Approved CAPEX</th>
                    <th className="num">Pending CAPEX</th>
                    <th>Utilisation</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.projects.map((p) => {
                    const pct = p.budget && Number(p.budget) > 0 ? (Number(p.totals.approvedCapex) / Number(p.budget)) * 100 : null;
                    return (
                      <tr key={p.id}>
                        <td>
                          <Link href={`/projects/${p.id}`} className="link">
                            {p.store.name}
                          </Link>
                          <div className="text-xs text-slate-500">
                            {p.name} · {p.store.code}
                          </div>
                        </td>
                        <td>
                          <DateText value={p.startDate} />
                        </td>
                        <td className="num">
                          <Money value={p.budget?.toString()} />
                        </td>
                        <td className="num font-medium text-emerald-700">
                          <Money value={p.totals.approvedCapex.toString()} />
                        </td>
                        <td className="num text-amber-700">
                          <Money value={p.totals.pendingCapex.toString()} />
                        </td>
                        <td className="w-32">
                          {pct === null ? (
                            <span className="text-xs text-slate-400">No budget</span>
                          ) : (
                            <div>
                              <div className="h-1.5 w-full rounded bg-slate-100">
                                <div className={`h-1.5 rounded ${pct > 100 ? "bg-red-500" : "bg-emerald-500"}`} style={{ width: `${Math.min(100, pct)}%` }} />
                              </div>
                              <div className="mt-0.5 text-xs text-slate-500">{pct.toFixed(0)}%</div>
                            </div>
                          )}
                        </td>
                        <td>
                          <StatusBadge status={p.status} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="space-y-5">
          <Card title="Approved CAPEX by category">
            {data.categoryCapex.length === 0 ? (
              <Empty>No approved invoices yet.</Empty>
            ) : (
              <ul className="space-y-3">
                {data.categoryCapex.map((c) => (
                  <li key={c.name}>
                    <div className="flex justify-between text-sm">
                      <span>{c.name}</span>
                      <span className="font-medium tabular-nums">{fmtMoney(c.amount.toString(), { compact: true })}</span>
                    </div>
                    <div className="mt-1 h-2 rounded bg-slate-100">
                      <div className="h-2 rounded bg-brand-500" style={{ width: `${(Number(c.amount) / maxCat) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Pending approval ageing">
            <TableWrap>
              <table className="table">
                <tbody>
                  {Object.entries(data.ageing).map(([bucket, n]) => (
                    <tr key={bucket}>
                      <td>{bucket}</td>
                      <td className={`num font-medium ${bucket === "30+ days" && n > 0 ? "text-red-600" : ""}`}>{n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Card>
        </div>
      </div>
    </>
  );
}
