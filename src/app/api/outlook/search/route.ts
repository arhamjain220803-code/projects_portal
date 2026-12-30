import { apiHandler } from "@/lib/auth";
import { badRequest } from "@/lib/errors";
import { outlookConfigured, searchMessages } from "@/lib/outlook/graph";

export const GET = apiHandler("email:link", async (req) => {
  if (!outlookConfigured()) return { configured: false, messages: [] };
  const q = req.nextUrl.searchParams.get("q") ?? "";
  if (q.trim().length < 2) throw badRequest("Enter at least 2 characters to search");
  try {
    return { configured: true, messages: await searchMessages(q) };
  } catch (err) {
    throw badRequest(err instanceof Error ? err.message : "Outlook search failed");
  }
});
