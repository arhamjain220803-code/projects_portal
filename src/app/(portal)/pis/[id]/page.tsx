import Link from "next/link";
import { notFound } from "next/navigation";
import { DatesEditor, DocumentUpload, WorkflowActions, DeleteButton } from "@/components/Actions";
import { EmailLinker } from "@/components/EmailLinker";
import { ApprovalHistory, DocumentsTable, EmailsTable } from "@/components/Tables";
import { Card, DateText, DescList, Empty, Money, PageHeader, StatusBadge } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { plain } from "@/lib/format";
import { dec, sum } from "@/lib/money";
import { outlookConfigured } from "@/lib/outlook/graph";
import { can } from "@/lib/permissions";
import { docActions } from "@/lib/workflow-ui";
import { getPi } from "@/services/pis";

export default async function PiDetail({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  let pi;
  try {
    pi = await getPi(id);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  }
  const activePoTotal = sum(pi.pos.filter((p) => !["CANCELLED", "REJECTED"].includes(p.status)).map((p) => p.amount));
  const overPi = activePoTotal.gt(dec(pi.amount));
  const canWrite = can(user.role, "txn:write");

  return (
    <>
      <PageHeader
        back={{ href: `/projects/${pi.projectId}?tab=pis`, label: `${pi.project.store.name} · ${pi.project.name}` }}
        title={
          <span className="flex items-center gap-2">
            PI {pi.piNumber} <StatusBadge status={pi.status} />
          </span>
        }
        actions={
          <>
            {canWrite && !["CANCELLED", "REJECTED"].includes(pi.status) && (
              <Link href={`/pos/new?piId=${pi.id}`} className="btn-primary">
                + Raise PO
              </Link>
            )}
            {can(user.role, "record:delete") && <DeleteButton type="pi" id={pi.id} what={`PI ${pi.piNumber}`} redirect={`/projects/${pi.projectId}?tab=pis`} />}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <Card title="PI details">
            <DescList
              items={[
                ["Store", `${pi.project.store.name} (${pi.project.store.code})`],
                ["Project", <Link key="p" className="link" href={`/projects/${pi.projectId}`}>{pi.project.name}</Link>],
                ["Category", pi.projectCategory.category.name],
                ["Subcategory", pi.subcategory.name],
                ["PI date", <DateText key="d" value={pi.piDate} />],
                ["PI amount", <Money key="a" value={pi.amount.toString()} />],
                ["Submitted by", pi.submittedBy?.name ?? "—"],
                ["Approved by", pi.approvedBy?.name ?? "—"],
                ["Description", pi.description ?? "—"],
              ]}
            />
          </Card>
          <Card title="Timeline dates">
            <DatesEditor url={`/api/pis/${pi.id}`} dates={plain({ startDate: pi.startDate, submissionDate: pi.submissionDate, approvalDate: pi.approvalDate, completionDate: pi.completionDate })} disabled={!canWrite} />
          </Card>
          <Card title={`Linked POs (${pi.pos.length})`} pad={false}>
            {overPi && <div className="mx-5 mt-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Total active PO value (₹{activePoTotal.toFixed(2)}) exceeds the PI amount.</div>}
            {pi.pos.length === 0 ? (
              <div className="p-5">
                <Empty>No POs raised against this PI yet.</Empty>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>PO number</th>
                      <th>Vendor</th>
                      <th>PO date</th>
                      <th className="num">Amount</th>
                      <th className="num">Invoices</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pi.pos.map((po) => (
                      <tr key={po.id}>
                        <td>
                          <Link className="link" href={`/pos/${po.id}`}>
                            {po.poNumber}
                          </Link>
                        </td>
                        <td>{po.vendorName}</td>
                        <td>
                          <DateText value={po.poDate} />
                        </td>
                        <td className="num">
                          <Money value={po.amount.toString()} />
                        </td>
                        <td className="num">{po._count.invoiceLinks}</td>
                        <td>
                          <StatusBadge status={po.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="Documents" actions={canWrite && <DocumentUpload target={{ docType: "PI", projectId: pi.projectId, piId: pi.id }} />}>
            <DocumentsTable docs={plain(pi.documents)} canDelete={can(user.role, "record:delete")} />
          </Card>
          <Card title="Email communication" actions={can(user.role, "email:link") && <EmailLinker target={{ projectId: pi.projectId, piId: pi.id }} outlookEnabled={outlookConfigured()} defaultQuery={pi.piNumber} />}>
            <EmailsTable emails={plain(pi.emails)} canVerify={can(user.role, "email:verify")} canLink={can(user.role, "email:link")} />
          </Card>
        </div>
        <div className="space-y-5">
          <Card title="Workflow">
            <WorkflowActions url={`/api/pis/${pi.id}/actions`} actions={docActions(pi.status, user.role)} />
            {docActions(pi.status, user.role).length === 0 && <p className="text-sm text-slate-500">No actions available for your role at this stage.</p>}
          </Card>
          <Card title="Approval history">
            <ApprovalHistory rows={plain(pi.approvals)} />
          </Card>
        </div>
      </div>
    </>
  );
}
