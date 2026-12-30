import Link from "next/link";
import { Card, DateText, Empty, Money, PageHeader, StatusBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const metadata = { title: "Approvals" };

const ageDays = (d: Date | null, fallback: Date) => Math.floor((Date.now() - (d ?? fallback).getTime()) / 86_400_000);

export default async function ApprovalsPage() {
  await requirePageUser();
  const [invoices, pis, pos] = await Promise.all([
    prisma.taxInvoice.findMany({
      where: { approvalStatus: { in: ["SUBMITTED", "DISPUTED"] } },
      include: { project: { include: { store: true } }, poLinks: { include: { po: { select: { poNumber: true } } } } },
      orderBy: { submissionDate: "asc" },
    }),
    prisma.purchaseIndent.findMany({ where: { status: "SUBMITTED" }, include: { project: { include: { store: true } } }, orderBy: { submissionDate: "asc" } }),
    prisma.purchaseOrder.findMany({ where: { status: "SUBMITTED" }, include: { project: { include: { store: true } } }, orderBy: { submissionDate: "asc" } }),
  ]);

  return (
    <>
      <PageHeader title="Approval queue" subtitle="Items awaiting a decision, oldest first. Approving an invoice adds it to project CAPEX." />
      <div className="space-y-5">
        <Card title={`Tax invoices (${invoices.length})`} pad={false}>
          {invoices.length === 0 ? (
            <div className="p-5">
              <Empty>No invoices awaiting approval.</Empty>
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
                    <th className="num">Net value</th>
                    <th>Submitted</th>
                    <th className="num">Age (days)</th>
                    <th>Match</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((i) => {
                    const age = ageDays(i.submissionDate, i.createdAt);
                    return (
                      <tr key={i.id}>
                        <td>
                          <Link className="link" href={`/invoices/${i.id}`}>
                            {i.invoiceNumber}
                          </Link>
                        </td>
                        <td>
                          {i.project.store.name}
                          <div className="text-xs text-slate-500">{i.project.name}</div>
                        </td>
                        <td>{i.vendorName}</td>
                        <td className="text-xs">{i.poLinks.map((l) => l.po.poNumber).join(", ")}</td>
                        <td className="num font-medium">
                          <Money value={i.totalAmount.toString()} />
                        </td>
                        <td>
                          <DateText value={i.submissionDate} />
                        </td>
                        <td className={`num ${age > 30 ? "font-semibold text-red-600" : age > 15 ? "text-amber-700" : ""}`}>{age}</td>
                        <td>
                          <StatusBadge status={i.matchStatus} />
                        </td>
                        <td>
                          <StatusBadge status={i.approvalStatus} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card title={`Purchase indents (${pis.length})`} pad={false}>
            {pis.length === 0 ? (
              <div className="p-5">
                <Empty>No PIs awaiting approval.</Empty>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>PI</th>
                      <th>Store</th>
                      <th className="num">Amount</th>
                      <th className="num">Age</th>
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
                        <td>{p.project.store.name}</td>
                        <td className="num">
                          <Money value={p.amount.toString()} />
                        </td>
                        <td className="num">{ageDays(p.submissionDate, p.createdAt)}d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title={`Purchase orders (${pos.length})`} pad={false}>
            {pos.length === 0 ? (
              <div className="p-5">
                <Empty>No POs awaiting approval.</Empty>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>PO</th>
                      <th>Vendor</th>
                      <th className="num">Amount</th>
                      <th className="num">Age</th>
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
                        <td>{p.vendorName}</td>
                        <td className="num">
                          <Money value={p.amount.toString()} />
                        </td>
                        <td className="num">{ageDays(p.submissionDate, p.createdAt)}d</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
