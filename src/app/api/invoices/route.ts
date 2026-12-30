import { apiHandler } from "@/lib/auth";
import { invoiceSchema, parseFilters } from "@/lib/validation";
import { invoiceWhere } from "@/services/dashboard";
import { createInvoice, listInvoices } from "@/services/invoices";

export const GET = apiHandler("project:view", async (req) => listInvoices(invoiceWhere(parseFilters(req.nextUrl.searchParams))));
export const POST = apiHandler("txn:write", async (req, user) => createInvoice(invoiceSchema.parse(await req.json()), user));
