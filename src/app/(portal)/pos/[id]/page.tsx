import Link from "next/link";
import { notFound } from "next/navigation";
import { DatesEditor, DocumentUpload, InlineAction, WorkflowActions, DeleteButton } from "@/components/Actions";
import { PaymentForm } from "@/components/forms/InvoicePanels";
import { ADVANCE_PO_STATUSES } from "@/lib/constants";
import { EmailLinker } from "@/components/EmailLinker";
import { ApprovalHistory, DocumentsTable, EmailsTable } from "@/components/Tables";
import { Card, DateText, DescList, Empty, Money, PageHeader, StatusBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { fmtMoney, plain } from "@/lib/format";
import { dec, sum } from "@/lib/money";
import { outlookConfigured } from "@/lib/outlook/graph";
import { can } from "@/lib/permissions";
import { docActions } from "@/lib/workflow-ui";
import { getPo } from "@/services/pos";

export default async function PoDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  let po;
  try {
    po = await getPo(id);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  }
  const canWrite = can(user.role, "txn:write");
  const invoiced = sum(po.invoiceLinks.filter((l) => l.invoice.approvalStatus !== "REJECTED").map((l) => l.invoice.totalAmount));
  const balance = dec(po.amount).minus(invoiced);
  const advanced = sum(po.advances.map((a) => a.amount));
  const adjusted = sum(po.advances.flatMap((a) => a.adjustments.map((x) => x.amount)));
  const advanceRoom = dec(po.amount).minus(advanced);
  const canPay = can(user.role, "payment:write");
  const advanceAllowed = (ADVANCE_PO_STATUSES as readonly string[]).includes(po.status);

  return (
    <>
      <PageHeader
        back={{ href: `/pis/${po.piId}`, label: `PI ${po.pi.piNumber}` }}
        title={
          <span className="flex items-center gap-2">
            PO {po.poNumber} <StatusBadge status={po.status} />
          </span>
        }
        actions={
          <>
            {canWrite && !["CANCELLED", "REJECTED"].includes(po.status) && (
              <Link href={`/invoices/new?poId=${po.id}`} className="btn-primary">
                + Add tax invoice
              </Link>
            )}
            {can(user.role, "record:delete") && <DeleteButton type="po" id={po.id} what={`PO ${po.poNumber}`} redirect={`/pis/${po.piId}`} />}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <Card title="PO details">
            <DescList
              items={[
                ["Store / Project", <Link key="p" className="link" href={`/projects/${po.projectId}`}>{`${po.project.store.name} · ${po.project.name}`}</Link>],
                ["Linked PI", <Link key="pi" className="link" href={`/pis/${po.piId}`}>{po.pi.piNumber}</Link>],
                ["Category / Subcategory", `${po.pi.projectCategory.category.name} / ${po.pi.subcategory.name}`],
                ["Vendor", po.vendorName],
                ["PO date", <DateText key="d" value={po.poDate} />],
                ["PO amount", <Money key="a" value={po.amount.toString()} />],
                ["GST included", <Money key="g" value={po.gstAmount?.toString()} />],
                ["Invoiced (excl. rejected)", <Money key="i" value={invoiced.toString()} />],
                ["Balance to invoice", <span key="b" className={balance.lt(0) ? "font-medium text-red-600" : ""}>{fmtMoney(balance.toString())}</span>],
                ["Submitted by", po.submittedBy?.name ?? "—"],
                ["Approved by", po.approvedBy?.name ?? "—"],
                ["Description", po.description ?? "—"],
              ]}
            />
          </Card>
          <Card title="Timeline dates">
            <DatesEditor url={`/api/pos/${po.id}`} dates={plain({ startDate: po.startDate, submissionDate: po.submissionDate, approvalDate: po.approvalDate, completionDate: po.completionDate })} disabled={!canWrite} />
          </Card>
          <Card title={`Associated tax invoices (${po.invoiceLinks.length})`} pad={false}>
            {po.invoiceLinks.length === 0 ? (
              <div className="p-5">
                <Empty>No invoices against this PO yet.</Empty>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Date</th>
                      <th className="num">Net value</th>
                      <th className="num">Allocated to this PO</th>
                      <th>Match</th>
                      <th>Approval</th>
                    </tr>
                  </thead>
                  <tbody>
                    {po.invoiceLinks.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <Link className="link" href={`/invoices/${l.invoiceId}`}>
                            {l.invoice.invoiceNumber}
                          </Link>
                        </td>
                        <td>
                          <DateText value={l.invoice.invoiceDate} />
                        </td>
                        <td className="num">
                          <Money value={l.invoice.totalAmount.toString()} />
                        </td>
                        <td className="num">
                          <Money value={l.allocatedAmount?.toString()} />
                        </td>
                        <td>
                          <StatusBadge status={l.invoice.matchStatus} />
                        </td>
                        <td>
                          <StatusBadge status={l.invoice.approvalStatus} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="Documents" actions={canWrite && <DocumentUpload target={{ docType: "PO", projectId: po.projectId, poId: po.id }} />}>
            <DocumentsTable docs={plain(po.documents)} canDelete={can(user.role, "record:delete")} />
          </Card>
          <Card title="Email communication" actions={can(user.role, "email:link") && <EmailLinker target={{ projectId: po.projectId, poId: po.id }} outlookEnabled={outlookConfigured()} defaultQuery={po.poNumber} />}>
            <EmailsTable emails={plain(po.emails)} canVerify={can(user.role, "email:verify")} canLink={can(user.role, "email:link")} />
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="Workflow">
            <WorkflowActions url={`/api/pos/${po.id}/actions`} actions={docActions(po.status, user.role)} />
            {docActions(po.status, user.role).length === 0 && <p className="text-sm text-slate-500">No actions available for your role at this stage.</p>}
          </Card>
          <Card title="Advance payments">
            <p className="mb-3 text-xs text-slate-500">Advances paid before the tax invoice. They do not affect CAPEX; Finance adjusts them against the invoice once it is approved.</p>
            <div className="mb-4 grid grid-cols-3 gap-2 text-center text-sm">
              <div className="rounded bg-slate-50 p-2">
                <div className="text-xs text-slate-500">Advance paid</div>
                <Money value={advanced.toString()} />
              </div>
              <div className="rounded bg-emerald-50 p-2">
                <div className="text-xs text-slate-500">Adjusted</div>
                <Money value={adjusted.toString()} />
              </div>
              <div className="rounded bg-amber-50 p-2">
                <div className="text-xs text-slate-500">Open</div>
                <Money value={advanced.minus(adjusted).toString()} />
              </div>
            </div>
            {canPay && advanceAllowed && advanceRoom.gt(0) && <PaymentForm url={`/api/pos/${po.id}/advances`} submitLabel="Record advance" defaultAmount="" />}
            {canPay && !advanceAllowed && <p className="text-sm text-slate-500">Advances can be recorded once the PO is approved.</p>}
            {po.advances.length > 0 && (
              <ul className="mt-3 divide-y divide-slate-100 text-sm">
                {po.advances.map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-2 py-2">
                    <div>
                      <div className="font-medium">
                        <Money value={a.amount.toString()} /> · {a.mode}
                      </div>
                      <div className="text-xs text-slate-500">
                        {a.referenceNumber} · <DateText value={a.paymentDate} /> · {a.createdBy.name}
                      </div>
                      {a.remarks && <div className="text-xs text-slate-500">{a.remarks}</div>}
                      {a.adjustments.map((x) => (
                        <div key={x.id} className="text-xs text-emerald-700">
                          Adjusted {fmtMoney(x.amount.toString())} against{" "}
                          <Link className="link" href={`/invoices/${x.invoice?.id}`}>
                            {x.invoice?.invoiceNumber}
                          </Link>
                        </div>
                      ))}
                    </div>
                    {canPay && a.adjustments.length === 0 && <InlineAction method="DELETE" url={`/api/payments/${a.id}`} label="Reverse" prompt="Reason for reversing this advance:" />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Approval history">
            <ApprovalHistory rows={plain(po.approvals)} />
          </Card>
        </div>
      </div>
    </>
  );
}
