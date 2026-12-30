import { apiHandler } from "@/lib/auth";
import { badRequest } from "@/lib/errors";
import { getMessage, outlookConfigured } from "@/lib/outlook/graph";
import { emailLinkSchema } from "@/lib/validation";
import { linkEmail, listEmails } from "@/services/emails";

export const GET = apiHandler("project:view", async (req) => listEmails(req.nextUrl.searchParams.get("projectId") ?? undefined));

/**
 * Link an email reference. For source=OUTLOOK the server re-fetches the message from
 * Graph so subject/sender/attachments come from Outlook, not from the client.
 */
export const POST = apiHandler("email:link", async (req, user) => {
  const body = await req.json();
  if (body?.source === "OUTLOOK") {
    if (!outlookConfigured()) throw badRequest("Outlook integration is not configured");
    if (!body.externalMessageId) throw badRequest("externalMessageId is required");
    const m = await getMessage(String(body.externalMessageId));
    return linkEmail(
      emailLinkSchema.parse({
        ...body,
        subject: m.subject,
        sender: m.sender || "(unknown)",
        recipients: m.recipients || "(none)",
        emailDate: m.receivedAt,
        attachments: m.attachments,
        webLink: m.webLink,
      }),
      user,
    );
  }
  return linkEmail(emailLinkSchema.parse({ ...body, source: "MANUAL" }), user);
});
