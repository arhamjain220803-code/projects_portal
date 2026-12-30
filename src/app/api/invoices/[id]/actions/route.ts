import { apiHandler } from "@/lib/auth";
import { invoiceActionSchema } from "@/lib/validation";
import { invoiceAction } from "@/services/invoices";

// Per-action permission (submit vs approve/reject/revoke) is enforced in the service.
export const POST = apiHandler("project:view", async (req, user, { id }) => invoiceAction(id, invoiceActionSchema.parse(await req.json()), user));
