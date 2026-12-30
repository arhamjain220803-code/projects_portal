import { EmailsTable } from "@/components/Tables";
import { Card, PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { plain } from "@/lib/format";
import { outlookConfigured } from "@/lib/outlook/graph";
import { can } from "@/lib/permissions";
import { listEmails } from "@/services/emails";

export const metadata = { title: "Outlook & Emails" };

export default async function EmailsPage() {
  const user = await requirePageUser();
  const emails = await listEmails();
  const configured = outlookConfigured();
  return (
    <>
      <PageHeader title="Outlook & email verification" subtitle="Email references linked to projects, PIs, POs and invoices. Linking or verifying an email never approves an invoice." />
      <Card className="mb-5">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className={`inline-flex h-2.5 w-2.5 rounded-full ${configured ? "bg-emerald-500" : "bg-slate-300"}`} />
          {configured ? (
            <span>
              Outlook connected to mailbox <strong>{process.env.OUTLOOK_MAILBOX}</strong> (read-only, Microsoft Graph). Use “Find in Outlook” on any PI, PO or invoice page to search and link emails.
            </span>
          ) : (
            <span className="text-slate-600">
              Outlook is not configured. Set <code className="rounded bg-slate-100 px-1">OUTLOOK_TENANT_ID</code>, <code className="rounded bg-slate-100 px-1">OUTLOOK_CLIENT_ID</code>, <code className="rounded bg-slate-100 px-1">OUTLOOK_CLIENT_SECRET</code> and <code className="rounded bg-slate-100 px-1">OUTLOOK_MAILBOX</code> (see README). Email references can still be added manually.
            </span>
          )}
        </div>
      </Card>
      <Card title={`Linked emails (${emails.length})`}>
        <EmailsTable emails={plain(emails)} canVerify={can(user.role, "email:verify")} canLink={can(user.role, "email:link")} />
      </Card>
    </>
  );
}
