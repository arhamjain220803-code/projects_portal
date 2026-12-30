import { fmtDateTime } from "@/lib/format";
import { DateText, Empty, StatusBadge, TableWrap } from "./ui";
import { DeleteButton, InlineAction } from "./Actions";

type Doc = { id: string; docType: string; originalName: string; sizeBytes: number; createdAt: string; uploadedBy?: { name: string } | null; sha256: string };

export function DocumentsTable({ docs, canDelete = false }: { docs: Doc[]; canDelete?: boolean }) {
  if (docs.length === 0) return <Empty>No documents uploaded yet.</Empty>;
  return (
    <TableWrap>
      <table className="table">
        <thead>
          <tr>
            <th>File</th>
            <th>Type</th>
            <th className="num">Size</th>
            <th>Uploaded by</th>
            <th>Uploaded</th>
            {canDelete && <th />}
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.id}>
              <td>
                <a className="link" href={`/api/documents/${d.id}?inline=1`} target="_blank" rel="noreferrer">
                  {d.originalName}
                </a>
                <div className="font-mono text-[10px] text-slate-400" title="SHA-256">
                  {d.sha256.slice(0, 16)}…
                </div>
              </td>
              <td>{d.docType}</td>
              <td className="num">{(d.sizeBytes / 1024).toFixed(0)} KB</td>
              <td>{d.uploadedBy?.name ?? "—"}</td>
              <td>{fmtDateTime(d.createdAt)}</td>
              {canDelete && (
                <td>
                  <DeleteButton small type="document" id={d.id} what={`document ${d.originalName}`} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

type Email = {
  id: string;
  subject: string;
  sender: string;
  recipients: string;
  emailDate: string;
  attachments: string | null;
  webLink: string | null;
  source: string;
  verificationStatus: string;
  verifiedBy?: { name: string } | null;
  pi?: { id: string; piNumber: string } | null;
  po?: { id: string; poNumber: string } | null;
  invoice?: { id: string; invoiceNumber: string } | null;
};

export function EmailsTable({ emails, canVerify, canLink }: { emails: Email[]; canVerify: boolean; canLink: boolean }) {
  if (emails.length === 0) return <Empty>No email references linked.</Empty>;
  return (
    <TableWrap>
      <table className="table">
        <thead>
          <tr>
            <th>Subject</th>
            <th>From / To</th>
            <th>Date</th>
            <th>Attachments</th>
            <th>Linked to</th>
            <th>Verification</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {emails.map((e) => {
            const att: Array<{ name: string }> = e.attachments ? JSON.parse(e.attachments) : [];
            return (
              <tr key={e.id}>
                <td className="max-w-xs whitespace-normal">
                  {e.webLink ? (
                    <a href={e.webLink} target="_blank" rel="noreferrer" className="link">
                      {e.subject}
                    </a>
                  ) : (
                    e.subject
                  )}
                  <div className="text-xs text-slate-400">{e.source === "OUTLOOK" ? "Outlook" : "Manual entry"}</div>
                </td>
                <td className="max-w-xs whitespace-normal text-xs">
                  <div>{e.sender}</div>
                  <div className="text-slate-500">→ {e.recipients}</div>
                </td>
                <td>
                  <DateText value={e.emailDate} />
                </td>
                <td className="max-w-[14rem] whitespace-normal text-xs">{att.length ? att.map((a) => a.name).join(", ") : "—"}</td>
                <td className="text-xs">
                  {e.pi && <div>PI {e.pi.piNumber}</div>}
                  {e.po && <div>PO {e.po.poNumber}</div>}
                  {e.invoice && <div>Inv {e.invoice.invoiceNumber}</div>}
                  {!e.pi && !e.po && !e.invoice && "Project"}
                </td>
                <td>
                  <StatusBadge status={e.verificationStatus} />
                  {e.verifiedBy && <div className="text-xs text-slate-500">by {e.verifiedBy.name}</div>}
                </td>
                <td className="space-x-1">
                  {canVerify && e.verificationStatus !== "VERIFIED" && <InlineAction method="PATCH" url={`/api/emails/${e.id}`} body={{ status: "VERIFIED" }} label="Verify" />}
                  {canVerify && e.verificationStatus !== "REJECTED" && <InlineAction method="PATCH" url={`/api/emails/${e.id}`} body={{ status: "REJECTED" }} label="Reject" />}
                  {canLink && <InlineAction method="DELETE" url={`/api/emails/${e.id}`} label="Unlink" confirm="Remove this email reference?" />}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableWrap>
  );
}

type ApprovalRow = { id: string; action: string; fromStatus: string | null; toStatus: string; comment: string | null; createdAt: string; user: { name: string } };

export function ApprovalHistory({ rows }: { rows: ApprovalRow[] }) {
  if (rows.length === 0) return <Empty>No workflow actions yet.</Empty>;
  return (
    <ol className="space-y-3">
      {rows.map((r) => (
        <li key={r.id} className="flex gap-3 text-sm">
          <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500" />
          <div>
            <div>
              <span className="font-medium">{r.action}</span> by {r.user.name} · <span className="text-slate-500">{fmtDateTime(r.createdAt)}</span>
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-xs">
              {r.fromStatus && <StatusBadge status={r.fromStatus} />} → <StatusBadge status={r.toStatus} />
            </div>
            {r.comment && <div className="mt-1 rounded bg-slate-50 px-2 py-1 text-xs text-slate-600">“{r.comment}”</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}

type AuditRow = { id: string; action: string; entityType: string; entityId: string; createdAt: string; user?: { name: string } | null; before: string | null; after: string | null };

export function AuditTable({ rows }: { rows: AuditRow[] }) {
  if (rows.length === 0) return <Empty>No activity recorded.</Empty>;
  return (
    <TableWrap>
      <table className="table">
        <thead>
          <tr>
            <th>When</th>
            <th>User</th>
            <th>Action</th>
            <th>Record</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{fmtDateTime(r.createdAt)}</td>
              <td>{r.user?.name ?? "System"}</td>
              <td className="font-medium">{r.action.replace(/_/g, " ")}</td>
              <td className="text-xs text-slate-500">
                {r.entityType} · {r.entityId.slice(-8)}
              </td>
              <td className="max-w-md whitespace-normal">
                {(r.before || r.after) && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-slate-500">View change</summary>
                    {r.before && <pre className="mt-1 max-h-48 overflow-auto rounded bg-red-50 p-2 text-[11px]">{JSON.stringify(JSON.parse(r.before), null, 1)}</pre>}
                    {r.after && <pre className="mt-1 max-h-48 overflow-auto rounded bg-emerald-50 p-2 text-[11px]">{JSON.stringify(JSON.parse(r.after), null, 1)}</pre>}
                  </details>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}
