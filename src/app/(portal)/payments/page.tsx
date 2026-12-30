import Link from "next/link";
import { FilterBar } from "@/components/FilterBar";
import { Card, DateText, Empty, KpiCard, Money, PageHeader, StatusBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { fmtMoney } from "@/lib/format";
import { sum } from "@/lib/money";
import { parseFilters } from "@/lib/validation";
import { invoiceWhere, poWhere } from "@/services/dashboard";
import { filterOptions } from "@/services/lookups";
import { listAdvances, listPayables } from "@/services/payments";

export const metadata = { title: "Payments" };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requirePageUser();
  const filters = parseFilters(await searchParams);
  const [rows, advances, options] = await Promise.all([
    listPayables(invoiceWhere({ ...filters, approvalStatus: null })),
    listAdvances(poWhere({ ...filters, status: null })),
    filterOptions(),
  ]);
  const openAdvances = sum(advances.map((a) => a.balance));
  const totalPayable = sum(rows.map((r) => r.totalAmount));
  const totalPaid = sum(rows.map((r) => r.paid));

  return (
    <>
      <PageHeader title="Payment tracking" subtitle="Advances paid against POs and payments against approved invoices. Payments do not affect CAPEX." />
      <FilterBar options={options} show={["storeId", "categoryId", "subcategoryId", "paymentStatus"]} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
        <KpiCard label="Approved invoices" value={rows.length} />
        <KpiCard label="Total payable" value={fmtMoney(totalPayable.toString(), { compact: true })} />
        <KpiCard label="Paid" tone="green" value={fmtMoney(totalPaid.toString(), { compact: true })} />
        <KpiCard label="Outstanding" tone="yellow" value={fmtMoney(totalPayable.minus(totalPaid).toString(), { compact: true })} />
        <KpiCard label="Open PO advances" value={fmtMoney(openAdvances.toString(), { compact: true })} />
      </div>
      <Card title="Invoice payments" pad={false}>
        {rows.length === 0 ? (
          <div className="p-5">
            <Empty>No approved invoices.</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Invoice number</th>
                  <th>Vendor</th>
                  <th>Store</th>
                  <th>Approved on</th>
                  <th className="num">Approved amount</th>
                  <th className="num">Paid</th>
                  <th className="num">Outstanding</th>
                  <th>Status</th>
                  <th>Last payment</th>
                  <th>Reference / Mode</th>
                  <th>Remarks</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link className="link" href={`/invoices/${r.id}`}>
                        {r.invoiceNumber}
                      </Link>
                    </td>
                    <td>{r.vendorName}</td>
                    <td>{r.project.store.name}</td>
                    <td>
                      <DateText value={r.approvalDate} />
                    </td>
                    <td className="num">
                      <Money value={r.totalAmount.toString()} />
                    </td>
                    <td className="num text-emerald-700">
                      <Money value={r.paid.toString()} />
                    </td>
                    <td className="num text-amber-700">
                      <Money value={r.outstanding.toString()} />
                    </td>
                    <td>
                      <StatusBadge status={r.paymentStatus} />
                    </td>
                    <td>
                      <DateText value={r.lastPayment?.paymentDate} />
                    </td>
                    <td className="text-xs">{r.lastPayment ? `${r.lastPayment.referenceNumber} · ${r.lastPayment.mode}` : "—"}</td>
                    <td className="max-w-[12rem] truncate text-xs">{r.lastPayment?.remarks ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="mt-5">
        <Card title={`PO advances (${advances.length})`} pad={false}>
          {advances.length === 0 ? (
            <div className="p-5">
              <Empty>No advances paid against POs. Record an advance from an approved PO&apos;s page.</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>PO number</th>
                    <th>Vendor</th>
                    <th>Store</th>
                    <th>Paid on</th>
                    <th>Reference / Mode</th>
                    <th className="num">Advance</th>
                    <th className="num">Adjusted</th>
                    <th className="num">Open balance</th>
                    <th>Adjusted against</th>
                  </tr>
                </thead>
                <tbody>
                  {advances.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <Link className="link" href={`/pos/${a.poId}`}>
                          {a.po?.poNumber}
                        </Link>
                      </td>
                      <td>{a.po?.vendorName}</td>
                      <td>{a.po?.project.store.name}</td>
                      <td>
                        <DateText value={a.paymentDate} />
                      </td>
                      <td className="text-xs">
                        {a.referenceNumber} · {a.mode}
                      </td>
                      <td className="num">
                        <Money value={a.amount.toString()} />
                      </td>
                      <td className="num text-emerald-700">
                        <Money value={a.adjusted.toString()} />
                      </td>
                      <td className="num text-amber-700">
                        <Money value={a.balance.toString()} />
                      </td>
                      <td className="text-xs">
                        {a.adjustments.length === 0
                          ? "—"
                          : a.adjustments.map((x, i) => (
                              <span key={x.id}>
                                {i > 0 && ", "}
                                <Link className="link" href={`/invoices/${x.invoice?.id}`}>
                                  {x.invoice?.invoiceNumber}
                                </Link>
                              </span>
                            ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
