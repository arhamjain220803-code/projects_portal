import { FilterBar } from "@/components/FilterBar";
import { Card, PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { filterOptions } from "@/services/lookups";

export const metadata = { title: "Reports & Export" };

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requirePageUser("report:export");
  const sp = await searchParams;
  const options = await filterOptions();
  const qs = new URLSearchParams(sp).toString();
  const href = (type: string, format: string) => `/api/reports/${type}?format=${format}${qs ? "&" + qs : ""}`;

  return (
    <>
      <PageHeader title="Reports & data export" subtitle="Set filters first - every export applies them. Figures are computed server-side from live records." />
      <FilterBar options={options} show={["storeId", "status", "startFrom", "startTo", "categoryId", "subcategoryId", "approvalStatus", "paymentStatus"]} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card title="Project-level report">
          <p className="mb-4 text-sm text-slate-600">
            One row per project: name, store, store code, start date, status, budget, total PI / PO / invoice amounts and total approved CAPEX.
          </p>
          <div className="flex flex-wrap gap-2">
            <a className="btn-primary" href={href("projects", "xlsx")}>
              ⇩ Excel (.xlsx)
            </a>
            <a className="btn-secondary" href={href("projects", "csv")}>
              ⇩ CSV
            </a>
            <a className="btn-secondary" href={href("projects", "pdf")}>
              ⇩ PDF summary
            </a>
          </div>
        </Card>
        <Card title="Transaction-level report">
          <p className="mb-4 text-sm text-slate-600">
            One row per Store → Project → Category → Subcategory → PI → PO → Invoice path, with all start / submission / approval / completion dates, approval and payment status.
            Invoices linked to several POs are flagged so CAPEX is never double-counted.
          </p>
          <div className="flex flex-wrap gap-2">
            <a className="btn-primary" href={href("transactions", "xlsx")}>
              ⇩ Excel (.xlsx)
            </a>
            <a className="btn-secondary" href={href("transactions", "csv")}>
              ⇩ CSV
            </a>
          </div>
        </Card>
      </div>
    </>
  );
}
