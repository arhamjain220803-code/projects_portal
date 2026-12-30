/**
 * Microsoft Graph (Outlook) integration - modular and optional (PRD §10).
 *
 * Uses the OAuth 2.0 client-credentials flow against an Azure AD app registration with
 * the *application* permission Mail.Read (admin consent), scoped to one shared mailbox
 * (OUTLOOK_MAILBOX). Read-only: the portal searches and references emails; it never
 * sends, modifies or deletes mail, and email sync never approves invoices.
 *
 * Whether to use delegated per-user sign-in instead is an open question (CLARIFICATIONS #9).
 */

export interface OutlookMessage {
  id: string;
  subject: string;
  sender: string;
  recipients: string;
  receivedAt: string;
  hasAttachments: boolean;
  webLink: string | null;
  preview: string;
}

export function outlookConfigured(): boolean {
  return !!(process.env.OUTLOOK_TENANT_ID && process.env.OUTLOOK_CLIENT_ID && process.env.OUTLOOK_CLIENT_SECRET && process.env.OUTLOOK_MAILBOX);
}

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;
  const body = new URLSearchParams({
    client_id: process.env.OUTLOOK_CLIENT_ID!,
    client_secret: process.env.OUTLOOK_CLIENT_SECRET!,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(process.env.OUTLOOK_TENANT_ID!)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) throw new Error(`Outlook authentication failed (${res.status})`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { token: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

async function graph<T>(path: string): Promise<T> {
  const token = await getToken();
  const res = await fetch(`https://graph.microsoft.com/v1.0${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Outlook request failed (${res.status})`);
  return (await res.json()) as T;
}

type GraphAddress = { emailAddress?: { name?: string; address?: string } };
type GraphMessage = {
  id: string;
  subject?: string;
  from?: GraphAddress;
  toRecipients?: GraphAddress[];
  ccRecipients?: GraphAddress[];
  receivedDateTime: string;
  hasAttachments: boolean;
  webLink?: string;
  bodyPreview?: string;
};

const addr = (a?: GraphAddress) => (a?.emailAddress ? `${a.emailAddress.name ?? ""} <${a.emailAddress.address ?? ""}>`.trim() : "");

function mapMessage(m: GraphMessage): OutlookMessage {
  return {
    id: m.id,
    subject: m.subject ?? "(no subject)",
    sender: addr(m.from),
    recipients: [...(m.toRecipients ?? []), ...(m.ccRecipients ?? [])].map(addr).join("; "),
    receivedAt: m.receivedDateTime,
    hasAttachments: m.hasAttachments,
    webLink: m.webLink ?? null,
    preview: m.bodyPreview ?? "",
  };
}

const mailbox = () => encodeURIComponent(process.env.OUTLOOK_MAILBOX!);
const SELECT = "id,subject,from,toRecipients,ccRecipients,receivedDateTime,hasAttachments,webLink,bodyPreview";

/** Search the configured mailbox, e.g. by PI/PO/invoice number or vendor name. */
export async function searchMessages(query: string, top = 25): Promise<OutlookMessage[]> {
  const q = query.replace(/"/g, "").trim();
  if (!q) return [];
  const data = await graph<{ value: GraphMessage[] }>(`/users/${mailbox()}/messages?$search=${encodeURIComponent(`"${q}"`)}&$top=${top}&$select=${SELECT}`);
  return data.value.map(mapMessage);
}

export async function getMessage(id: string): Promise<OutlookMessage & { attachments: Array<{ name: string; size: number }> }> {
  const m = await graph<GraphMessage>(`/users/${mailbox()}/messages/${encodeURIComponent(id)}?$select=${SELECT}`);
  const att = m.hasAttachments
    ? await graph<{ value: Array<{ name: string; size: number }> }>(`/users/${mailbox()}/messages/${encodeURIComponent(id)}/attachments?$select=name,size`)
    : { value: [] };
  return { ...mapMessage(m), attachments: att.value.map((a) => ({ name: a.name, size: a.size })) };
}
