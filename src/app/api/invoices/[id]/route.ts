import { apiHandler } from "@/lib/auth";
import { invoiceUpdateSchema } from "@/lib/validation";
import { getInvoice, updateInvoice } from "@/services/invoices";

export const GET = apiHandler("project:view", async (_req, _user, { id }) => getInvoice(id));
export const PATCH = apiHandler("txn:write", async (req, user, { id }) => updateInvoice(id, invoiceUpdateSchema.parse(await req.json()), user));
