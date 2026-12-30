import Link from "next/link";
import { notFound } from "next/navigation";
import { DocumentUpload, InlineAction, DeleteButton } from "@/components/Actions";
import { EmailLinker } from "@/components/EmailLinker";
import { AddProjectCategory, AddSubcategory } from "@/components/forms/ProjectCategoryManager";
import { AuditTable, DocumentsTable, EmailsTable } from "@/components/Tables";
import { Card, DateText, DescList, Empty, KpiCard, Money, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { fmtMoney, plain } from "@/lib/format";
import { dec, sum } from "@/lib/money";
import { outlookConfigured } from "@/lib/outlook/graph";
import { can } from "@/lib/permissions";
import { listCategories } from "@/services/masters";
import { getProjectWorkspace } from "@/services/projects";
import { listAdvances } from "@/services/payments";

const TABS = [
  ["overview", "Overview"],
  ["categories", "Categories & CAPEX"],
  ["pis", "PI Records"],
  ["pos", "PO Records"],
  ["invoices", "Tax Invoices"],
  ["payments", "Approvals & Payments"],
  ["documents", "Documents"],
  ["emails", "Emails"],
  ["activity", "Activity History"],
] as const;

export default async function ProjectWorkspace({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  const { tab = "overview" } = await searchParams;
  let ws;
  try {
    ws = await getProjectWorkspace(id);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  }
  const { project, pis, pos, invoices, documents, emails, activity, breakdown, totals, basis } = ws;
  const advances = tab === "payments" ? await listAdvances({ projectId: id }) : [];
  const canWrite = can(user.role, "txn:write");
  const capex = totals!;
  const budget = project.budget ? dec(project.budget) : null;

  return (
    <>
      <PageHeader
        back={{ href: "/projects", label: "Projects" }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {project.name} <StatusBadge status={project.status} />
          </span>
        }
        subtitle={`${project.store.name} (${project.store.code}) · Started ${new Date(project.startDate).toLocaleDateString("en-IN")}`}
        actions={
          <>
            {canWrite && (
              <Link href={`/pis/new?projectId=${project.id}`} className="btn-primary">
                + New PI
              </Link>
            )}
            {can(user.role, "project:write") && (
              <Link href={`/projects/${project.id}/edit`} className="btn-secondary">
                Edit project
              </Link>
            )}
            {can(user.role, "report:export") && (
              <a className="btn-secondary" href={`/api/reports/transactions?format=xlsx&projectId=${project.id}`}>
                ⇩ Export transactions
              </a>
            )}
            {can(user.role, "record:delete") && <DeleteButton type="project" id={project.id} what={`project "${project.name}"`} redirect="/projects" />}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Budget" value={budget ? fmtMoney(budget.toString(), { compact: true }) : "—"} />
        <KpiCard label="PI value" value={fmtMoney(capex.pi.toString(), { compact: true })} />
        <KpiCard label="PO value" value={fmtMoney(capex.po.toString(), { compact: true })} />
        <KpiCard label="Invoiced" value={fmtMoney(capex.invoice.toString(), { compact: true })} hint="Excl. rejected" />
        <KpiCard label="Approved CAPEX" tone="green" value={fmtMoney(capex.approvedCapex.toString(), { compact: true })} hint={budget ? `${capex.approvedCapex.div(budget.gt(0) ? budget : 1).times(100).toFixed(0)}% of budget` : fmtMoney(capex.approvedCapex.toString())} />
        <KpiCard label="Pending CAPEX" tone="yellow" value={fmtMoney(capex.pendingCapex.toString(), { compact: true })} hint="Awaiting approval" />
      </div>

      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map(([key, label]) => (
          <Link key={key} href={`?tab=${key}`} className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            {label}
          </Link>
        ))}
      </div>

      {tab === "overview" && (
        <div className="space-y-5">
          <Card title="Project overview">
            <DescList
              items={[
                ["Project name", project.name],
                ["Store", `${project.store.name} (${project.store.code})`],
                ["Location", [project.store.city, project.store.state].filter(Boolean).join(", ") || "—"],
                ["Format", project.format?.name ?? "—"],
                ["Start date", <DateText key="d" value={project.startDate} />],
                ["Owner", project.owner?.name ?? "—"],
                ["Budget", <Money key="b" value={project.budget?.toString()} />],
                ["Created by", project.createdBy.name],
                ["CAPEX basis", basis === "TAXABLE" ? "Taxable value (excl. GST)" : "Net value (incl. GST)"],
              ]}
            />
            {project.description && <p className="mt-4 whitespace-pre-wrap text-sm text-slate-600">{project.description}</p>}
          </Card>
          <Card title="Workflow snapshot">
            <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
              <Snapshot label="PIs" items={pis.map((p) => p.status)} />
              <Snapshot label="POs" items={pos.map((p) => p.status)} />
              <Snapshot label="Invoices" items={invoices.map((i) => i.approvalStatus)} />
            </div>
          </Card>
        </div>
      )}

      {tab === "categories" && (
        <CategoriesTab project={project} pis={pis} breakdown={breakdown} canEdit={can(user.role, "category:write")} canWrite={canWrite} />
      )}

      {tab === "pis" && (
        <Card title={`Purchase indents (${pis.length})`} actions={canWrite && <Link href={`/pis/new?projectId=${project.id}`} className="btn-primary btn-sm">+ New PI</Link>} pad={false}>
          {pis.length === 0 ? (
            <div className="p-5">
              <Empty>No PIs yet.</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>PI number</th>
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
                        {p.projectCategory.category.name} <span className="text-slate-400">/</span> {p.subcategory.name}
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
      )}

      {tab === "pos" && (
        <Card title={`Purchase orders (${pos.length})`} pad={false}>
          {pos.length === 0 ? (
            <div className="p-5">
              <Empty>No POs yet. Open a PI to raise a PO against it.</Empty>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>PO number</th>
                    <th>PI</th>
                    <th>Vendor</th>
                    <th>Category / Subcategory</th>
                    <th>PO date</th>
                    <th className="num">Amount</th>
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
      )}

      {tab === "invoices" && <InvoiceTable invoices={invoices} />}

      {tab === "payments" && (
        <Card title="Approvals & payments" pad={false}>
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Vendor</th>
                  <th className="num">Net value</th>
                  <th>Approval</th>
                  <th>Approved on</th>
                  <th>Added to CAPEX</th>
                  <th className="num">Paid</th>
                  <th>Payment</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <Link className="link" href={`/invoices/${i.id}`}>
                        {i.invoiceNumber}
                      </Link>
                    </td>
                    <td>{i.vendorName}</td>
                    <td className="num">
                      <Money value={i.totalAmount.toString()} />
                    </td>
                    <td>
                      <StatusBadge status={i.approvalStatus} />
                    </td>
                    <td>
                      <DateText value={i.approvalDate} />
                    </td>
                    <td>{i.approvalStatus === "APPROVED" ? <span className="font-medium text-emerald-700">Yes</span> : <span className="text-slate-400">No</span>}</td>
                    <td className="num">
                      <Money value={sum(i.payments.map((p) => p.amount)).toString()} />
                    </td>
                    <td>{i.approvalStatus === "APPROVED" ? <StatusBadge status={i.paymentStatus} /> : <span className="text-xs text-slate-400">n/a</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {invoices.length === 0 && (
              <div className="p-5">
                <Empty>No invoices yet.</Empty>
              </div>
            )}
          </div>
        </Card>
      )}

      {tab === "payments" && (
        <div className="mt-5">
          <Card title="PO advances" pad={false}>
            {advances.length === 0 ? (
              <div className="p-5">
                <Empty>No advances paid against this project&apos;s POs.</Empty>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>PO</th>
                      <th>Vendor</th>
                      <th>Paid on</th>
                      <th>Reference / Mode</th>
                      <th className="num">Advance</th>
                      <th className="num">Adjusted</th>
                      <th className="num">Open balance</th>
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
                        <td>
                          <DateText value={a.paymentDate} />
                        </td>
                        <td className="text-xs">
                          {a.referenceNumber} · {a.mode}
                        </td>
                        <td className="num">
                          <Money value={a.amount.toString()} />
                        </td>
                        <td className="num">
                          <Money value={a.adjusted.toString()} />
                        </td>
                        <td className="num">
                          <Money value={a.balance.toString()} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "documents" && (
        <Card title="Documents" actions={canWrite && <DocumentUpload target={{ docType: "OTHER", projectId: project.id }} />}>
          <DocumentsTable docs={plain(documents)} canDelete={can(user.role, "record:delete")} />
        </Card>
      )}

      {tab === "emails" && (
        <Card title="Email communications" actions={can(user.role, "email:link") && <EmailLinker target={{ projectId: project.id }} outlookEnabled={outlookConfigured()} defaultQuery={project.store.name} />}>
          <EmailsTable emails={plain(emails)} canVerify={can(user.role, "email:verify")} canLink={can(user.role, "email:link")} />
        </Card>
      )}

      {tab === "activity" && (
        <Card title="Activity history">
          <AuditTable rows={plain(activity)} />
        </Card>
      )}
    </>
  );
}

function Snapshot({ label, items }: { label: string; items: string[] }) {
  const counts = items.reduce<Record<string, number>>((a, s) => ((a[s] = (a[s] ?? 0) + 1), a), {});
  return (
    <div>
      <div className="mb-2 font-medium">
        {label} <span className="text-slate-400">({items.length})</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(counts).map(([s, n]) => (
          <StatusBadge key={s} status={s} label={`${n} · ${s.replace(/_/g, " ").toLowerCase()}`} />
        ))}
        {items.length === 0 && <span className="text-slate-400">None</span>}
      </div>
    </div>
  );
}

type WS = Awaited<ReturnType<typeof getProjectWorkspace>>;

async function CategoriesTab({ project, pis, breakdown, canEdit, canWrite }: { project: WS["project"]; pis: WS["pis"]; breakdown: WS["breakdown"]; canEdit: boolean; canWrite: boolean }) {
  const all = await listCategories();
  const enabled = new Set(project.categories.map((c) => c.categoryId));
  return (
    <div className="space-y-4">
      {canEdit && (
        <Card>
          <AddProjectCategory projectId={project.id} available={all.filter((c) => !enabled.has(c.id)).map((c) => ({ id: c.id, name: c.name }))} />
        </Card>
      )}
      {project.categories.length === 0 && <Empty>No categories enabled on this project yet.</Empty>}
      {project.categories.map((pc) => {
        const cat = breakdown.byCategory.get(pc.id);
        const catPis = pis.filter((p) => p.projectCategoryId === pc.id);
        return (
          <details key={pc.id} className="card group" open={catPis.length > 0}>
            <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="flex items-center gap-2">
                <span className="text-slate-400 transition group-open:rotate-90">▶</span>
                <span className="font-semibold">{pc.category.name}</span>
                <span className="text-xs text-slate-500">{catPis.length} PI(s)</span>
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                <span>
                  Budget: <Money value={pc.budget?.toString()} />
                </span>
                <span className="text-emerald-700">
                  Approved: <Money value={cat?.approved.toString() ?? "0"} />
                </span>
                <span className="text-amber-700">
                  Pending: <Money value={cat?.pending.toString() ?? "0"} />
                </span>
              </div>
            </summary>
            <div className="border-t border-slate-100 px-5 py-4">
              <TableWrap>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Subcategory</th>
                      <th className="num">PIs</th>
                      <th className="num">PI value</th>
                      <th className="num">Approved CAPEX</th>
                      <th className="num">Pending CAPEX</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pc.category.subcategories.map((sc) => {
                      const s = breakdown.bySubcategory.get(`${pc.id}:${sc.id}`);
                      const scPis = catPis.filter((p) => p.subcategoryId === sc.id);
                      return (
                        <tr key={sc.id}>
                          <td>
                            {sc.name}
                            {scPis.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {scPis.map((p) => (
                                  <Link key={p.id} href={`/pis/${p.id}`} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-brand-700 hover:bg-brand-50">
                                    {p.piNumber}
                                  </Link>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="num">{scPis.length}</td>
                          <td className="num">
                            <Money value={sum(scPis.filter((p) => !["CANCELLED", "REJECTED"].includes(p.status)).map((p) => p.amount)).toString()} />
                          </td>
                          <td className="num text-emerald-700">
                            <Money value={s?.approved.toString() ?? "0"} />
                          </td>
                          <td className="num text-amber-700">
                            <Money value={s?.pending.toString() ?? "0"} />
                          </td>
                          <td className="text-right">
                            {canWrite && (
                              <Link className="link text-xs" href={`/pis/new?projectId=${project.id}&projectCategoryId=${pc.id}&subcategoryId=${sc.id}`}>
                                + PI
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrap>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                {canEdit && <AddSubcategory categoryId={pc.categoryId} />}
                {canEdit && catPis.length === 0 && (
                  <InlineAction method="DELETE" url={`/api/project-categories/${pc.id}`} label="Remove category from project" confirm={`Remove ${pc.category.name} from this project?`} />
                )}
              </div>
            </div>
          </details>
        );
      })}
    </div>
  );
}

function InvoiceTable({ invoices }: { invoices: WS["invoices"] }) {
  return (
    <Card title={`Tax invoices (${invoices.length})`} pad={false}>
      {invoices.length === 0 ? (
        <div className="p-5">
          <Empty>No invoices yet. Open a PO to add an invoice against it.</Empty>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Vendor</th>
                <th>PO(s)</th>
                <th>Category / Subcategory</th>
                <th>Invoice date</th>
                <th className="num">Taxable</th>
                <th className="num">GST</th>
                <th className="num">Net value</th>
                <th>Match</th>
                <th>Approval</th>
                <th>Payment</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td>
                    <Link className="link" href={`/invoices/${i.id}`}>
                      {i.invoiceNumber}
                    </Link>
                  </td>
                  <td>{i.vendorName}</td>
                  <td className="text-xs">{i.poLinks.map((l) => l.po.poNumber).join(", ")}</td>
                  <td>
                    {i.projectCategory.category.name} / {i.subcategory.name}
                  </td>
                  <td>
                    <DateText value={i.invoiceDate} />
                  </td>
                  <td className="num">
                    <Money value={i.taxableAmount.toString()} />
                  </td>
                  <td className="num">
                    <Money value={i.gstAmount.toString()} />
                  </td>
                  <td className="num font-medium">
                    <Money value={i.totalAmount.toString()} />
                  </td>
                  <td>
                    <StatusBadge status={i.matchStatus} />
                  </td>
                  <td>
                    <StatusBadge status={i.approvalStatus} />
                  </td>
                  <td>{i.approvalStatus === "APPROVED" ? <StatusBadge status={i.paymentStatus} /> : <span className="text-xs text-slate-400">n/a</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
