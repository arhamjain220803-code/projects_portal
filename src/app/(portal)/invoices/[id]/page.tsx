import Link from "next/link";
import { notFound } from "next/navigation";
import { DatesEditor, DocumentUpload, InlineAction, WorkflowActions, DeleteButton } from "@/components/Actions";
import { EmailLinker } from "@/components/EmailLinker";
import { AdvanceAdjustForm, LinkPoForm, PaymentForm, RunMatchButton, VerifyMatchForm } from "@/components/forms/InvoicePanels";
import { ApprovalHistory, DocumentsTable, EmailsTable } from "@/components/Tables";
import { Card, DateText, DescList, Empty, Money, PageHeader, StatusBadge, TableWrap, ToneBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { fmtDateTime, fmtMoney, plain } from "@/lib/format";
import type { CompareResult, ExtractedInvoice } from "@/lib/matching/compare";
import { dec, sum } from "@/lib/money";
import { outlookConfigured } from "@/lib/outlook/graph";
import { can } from "@/lib/permissions";
import { invoiceActions } from "@/lib/workflow-ui";
import { invoiceCapexValue } from "@/services/capex";
import { getInvoice } from "@/services/invoices";
import { aiConfigured } from "@/lib/ai/extractor";
import { availableAdvances } from "@/services/payments";
import { PAYMENT_KIND_LABELS, type PaymentKind } from "@/lib/constants";
import { getCapexBasis } from "@/services/settings";

const RESULT_TONE = { MATCH: "green", PARTIAL: "yellow", MISMATCH: "red", NOT_AVAILABLE: "gray" } as const;

export default async function InvoiceDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  let inv;
  try {
    inv = await getInvoice(id);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  }
  const basis = await getCapexBasis();
  const canWrite = can(user.role, "txn:write");
  const editable = ["DRAFT", "SUBMITTED", "REJECTED", "DISPUTED"].includes(inv.approvalStatus);
  const paid = sum(inv.payments.map((p) => p.amount));
  const outstanding = dec(inv.totalAmount).minus(paid);
  const latest = inv.aiExtractions[0];
  const comparison: CompareResult | null = latest ? JSON.parse(latest.comparison) : null;
  const extracted: ExtractedInvoice | null = latest ? JSON.parse(latest.extracted) : null;
  const aiEnabled = aiConfigured();
  const openAdvances = inv.approvalStatus === "APPROVED" && can(user.role, "payment:write") ? await availableAdvances(inv.id) : [];
  const poAdvanceCount = await prisma.payment.count({ where: { kind: "ADVANCE", poId: { in: inv.poLinks.map((l) => l.poId) } } });
  const actions = invoiceActions(inv.approvalStatus, inv.matchStatus, user.role);

  // Other POs that could be linked (same project + subcategory).
  const linkable = editable && canWrite
    ? await prisma.purchaseOrder.findMany({
        where: { projectId: inv.projectId, pi: { projectCategoryId: inv.projectCategoryId, subcategoryId: inv.subcategoryId }, status: { notIn: ["CANCELLED", "REJECTED"] }, id: { notIn: inv.poLinks.map((l) => l.poId) } },
        select: { id: true, poNumber: true, vendorName: true },
      })
    : [];

  return (
    <>
      <PageHeader
        back={{ href: `/projects/${inv.projectId}?tab=invoices`, label: `${inv.project.store.name} · ${inv.project.name}` }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            Invoice {inv.invoiceNumber} <StatusBadge status={inv.approvalStatus} /> <StatusBadge status={inv.matchStatus} />
          </span>
        }
        subtitle={
          inv.approvalStatus === "APPROVED"
            ? `Counted in project CAPEX: ${fmtMoney(invoiceCapexValue(inv, basis).toString())}`
            : "Not counted in CAPEX until approved"
        }
        actions={can(user.role, "record:delete") && <DeleteButton type="invoice" id={inv.id} what={`invoice ${inv.invoiceNumber}`} redirect={`/projects/${inv.projectId}?tab=invoices`} />}
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <Card title="Invoice details">
            <DescList
              items={[
                ["Vendor", inv.vendorName],
                ["Invoice date", <DateText key="d" value={inv.invoiceDate} />],
                ["Store / Project", <Link key="p" className="link" href={`/projects/${inv.projectId}`}>{`${inv.project.store.name} · ${inv.project.name}`}</Link>],
                ["Category / Subcategory", `${inv.projectCategory.category.name} / ${inv.subcategory.name}`],
                ["Taxable amount", <Money key="t" value={inv.taxableAmount.toString()} />],
                ["GST amount", <Money key="g" value={inv.gstAmount.toString()} />],
                ["Net value", <strong key="n"><Money value={inv.totalAmount.toString()} /></strong>],
                ["Submitted by", inv.submittedBy?.name ?? "—"],
                ["Approved by", inv.approvedBy?.name ?? "—"],
                ["Remarks", inv.remarks ?? "—"],
              ]}
            />
          </Card>

          <Card title="Linked purchase orders">
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    <th>PO</th>
                    <th>PI</th>
                    <th>Vendor</th>
                    <th className="num">PO amount</th>
                    <th className="num">Allocated</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {inv.poLinks.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <Link className="link" href={`/pos/${l.poId}`}>
                          {l.po.poNumber}
                        </Link>
                      </td>
                      <td>
                        <Link className="link" href={`/pis/${l.po.piId}`}>
                          {l.po.pi.piNumber}
                        </Link>
                      </td>
                      <td>{l.po.vendorName}</td>
                      <td className="num">
                        <Money value={l.po.amount.toString()} />
                      </td>
                      <td className="num">
                        <Money value={l.allocatedAmount?.toString()} />
                      </td>
                      <td className="text-right">
                        {editable && canWrite && inv.poLinks.length > 1 && <InlineAction method="DELETE" url={`/api/invoices/${inv.id}/pos?poId=${l.poId}`} label="Unlink" confirm="Unlink this PO?" />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <LinkPoForm invoiceId={inv.id} options={linkable.map((p) => ({ id: p.id, label: `${p.poNumber} · ${p.vendorName}` }))} />
          </Card>

          <Card
            title={aiEnabled ? "AI document matching (invoice ↔ PO)" : "Invoice ↔ PO matching"}
            actions={can(user.role, "match:run") && editable && <RunMatchButton invoiceId={inv.id} aiEnabled={aiEnabled} hasDocument={inv.documents.some((d) => d.docType === "INVOICE")} />}
          >
            {!latest ? (
              <Empty>No match has been run yet.{!aiEnabled && " AI extraction is off (no AI provider or API key set in .env); a rule-based comparison of the entered data will be used."}</Empty>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <StatusBadge status={latest.matchStatus} />
                  <span className="text-slate-500">
                    {latest.provider === "anthropic" ? `AI extraction (${latest.model})` : "Rule-based check"} · {fmtDateTime(latest.createdAt)} · by {latest.createdBy.name}
                  </span>
                </div>
                {latest.error && <div className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{latest.error}</div>}
                {comparison && (
                  <>
                    <p className="text-sm text-slate-600">{comparison.summary}</p>
                    <TableWrap>
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Check</th>
                            <th>Invoice</th>
                            <th>Compared with</th>
                            <th>Result</th>
                          </tr>
                        </thead>
                        <tbody>
                          {comparison.checks.map((c) => (
                            <tr key={c.field}>
                              <td>
                                {c.label}
                                {c.note && <div className="text-xs text-slate-400">{c.note}</div>}
                              </td>
                              <td className="max-w-[12rem] whitespace-normal">{c.invoiceValue ?? "—"}</td>
                              <td className="max-w-[12rem] whitespace-normal">{c.compareValue ?? "—"}</td>
                              <td>
                                <ToneBadge tone={RESULT_TONE[c.result]}>{c.result.replace("_", " ").toLowerCase()}</ToneBadge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </TableWrap>
                  </>
                )}
                {extracted && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-slate-500">Extracted data (kept for audit)</summary>
                    <pre className="mt-2 max-h-72 overflow-auto rounded bg-slate-50 p-3 text-xs">{JSON.stringify(extracted, null, 2)}</pre>
                  </details>
                )}
                {inv.aiExtractions.length > 1 && <p className="text-xs text-slate-400">{inv.aiExtractions.length - 1} earlier run(s) retained in the audit trail.</p>}
              </div>
            )}
            <div className="mt-5 border-t border-slate-100 pt-4">
              <div className="mb-2 text-sm font-medium">Manual verification</div>
              {inv.matchVerifiedBy ? (
                <p className="mb-3 text-sm text-slate-600">
                  Verified as <StatusBadge status={inv.matchStatus} /> by {inv.matchVerifiedBy.name} on {fmtDateTime(inv.matchVerifiedAt)}
                </p>
              ) : (
                <p className="mb-3 text-xs text-slate-500">AI / rule results are advisory. An authorised Finance user must verify before approval.</p>
              )}
              {can(user.role, "match:verify") && editable && <VerifyMatchForm invoiceId={inv.id} current={inv.matchStatus} />}
            </div>
          </Card>

          <Card title="Timeline dates">
            <DatesEditor url={`/api/invoices/${inv.id}`} dates={plain({ startDate: inv.startDate, submissionDate: inv.submissionDate, approvalDate: inv.approvalDate, completionDate: inv.completionDate })} disabled={!canWrite} />
          </Card>

          <Card title="Documents" actions={canWrite && <DocumentUpload target={{ docType: "INVOICE", projectId: inv.projectId, invoiceId: inv.id }} />}>
            <DocumentsTable docs={plain(inv.documents)} canDelete={can(user.role, "record:delete")} />
          </Card>

          <Card title="Email communication" actions={can(user.role, "email:link") && <EmailLinker target={{ projectId: inv.projectId, invoiceId: inv.id }} outlookEnabled={outlookConfigured()} defaultQuery={inv.invoiceNumber} />}>
            <EmailsTable emails={plain(inv.emails)} canVerify={can(user.role, "email:verify")} canLink={can(user.role, "email:link")} />
          </Card>
        </div>

        <div className="space-y-5">
          <Card title="Approval">
            {actions.length > 0 ? <WorkflowActions url={`/api/invoices/${inv.id}/actions`} actions={actions} /> : <p className="text-sm text-slate-500">No actions available for your role at this stage.</p>}
            {inv.approvalStatus === "SUBMITTED" && inv.matchStatus !== "MATCHED" && can(user.role, "invoice:approve") && (
              <p className="mt-3 text-xs text-amber-700">Match status is {inv.matchStatus.replace(/_/g, " ").toLowerCase()} - approval will require a justification comment.</p>
            )}
          </Card>

          <Card title="Payment">
            {inv.approvalStatus !== "APPROVED" ? (
              <p className="text-sm text-slate-500">
                Payments can be recorded once the invoice is approved.
                {poAdvanceCount > 0 && " An advance has been paid on a linked PO - it can be adjusted against this invoice after approval."}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-3 gap-2 text-center text-sm">
                  <div className="rounded bg-slate-50 p-2">
                    <div className="text-xs text-slate-500">Payable</div>
                    <Money value={inv.totalAmount.toString()} />
                  </div>
                  <div className="rounded bg-emerald-50 p-2">
                    <div className="text-xs text-slate-500">Paid</div>
                    <Money value={paid.toString()} />
                  </div>
                  <div className="rounded bg-amber-50 p-2">
                    <div className="text-xs text-slate-500">Outstanding</div>
                    <Money value={outstanding.toString()} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <StatusBadge status={inv.paymentStatus} />
                  {can(user.role, "payment:write") && (
                    <InlineAction method="POST" url={`/api/invoices/${inv.id}/payment-hold`} body={{ onHold: inv.paymentStatus !== "ON_HOLD" }} label={inv.paymentStatus === "ON_HOLD" ? "Release hold" : "Put on hold"} />
                  )}
                </div>
                {can(user.role, "payment:write") && outstanding.gt(0) && inv.paymentStatus !== "ON_HOLD" && (
                  <>
                    <AdvanceAdjustForm
                      invoiceId={inv.id}
                      outstanding={outstanding.toFixed(2)}
                      advances={openAdvances.map((a) => ({
                        id: a.id,
                        balance: a.balance.toFixed(2),
                        label: `PO ${a.po?.poNumber} · ${a.referenceNumber} · open ${fmtMoney(a.balance.toString())}`,
                      }))}
                    />
                    <PaymentForm url={`/api/invoices/${inv.id}/payments`} defaultAmount={outstanding.toFixed(2)} />
                  </>
                )}
                {inv.payments.length > 0 && (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {inv.payments.map((p) => (
                      <li key={p.id} className="flex items-start justify-between gap-2 py-2">
                        <div>
                          <div className="font-medium">
                            <Money value={p.amount.toString()} /> · {p.mode}
                            {p.kind !== "INVOICE" && <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-800">{PAYMENT_KIND_LABELS[p.kind as PaymentKind]}</span>}
                          </div>
                          <div className="text-xs text-slate-500">
                            {p.referenceNumber} · <DateText value={p.paymentDate} /> · {p.createdBy.name}
                          </div>
                          {p.remarks && <div className="text-xs text-slate-500">{p.remarks}</div>}
                        </div>
                        {can(user.role, "payment:write") && <InlineAction method="DELETE" url={`/api/payments/${p.id}`} label="Reverse" prompt={p.kind === "ADVANCE_ADJUSTMENT" ? "Reason for reversing this advance adjustment (the advance becomes open again):" : "Reason for reversing this payment:"} />}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Card>

          <Card title="Approval history">
            <ApprovalHistory rows={plain(inv.approvals)} />
          </Card>
        </div>
      </div>
    </>
  );
}
