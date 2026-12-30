import { z } from "zod";
import { apiHandler } from "@/lib/auth";
import { badRequest } from "@/lib/errors";
import { moneyField } from "@/lib/validation";
import { linkInvoicePo, unlinkInvoicePo } from "@/services/invoices";

const linkSchema = z.object({ poId: z.string().min(1), allocatedAmount: moneyField.optional().nullable() });

export const POST = apiHandler("txn:write", async (req, user, { id }) => {
  const { poId, allocatedAmount } = linkSchema.parse(await req.json());
  return linkInvoicePo(id, poId, allocatedAmount ?? null, user);
});
export const DELETE = apiHandler("txn:write", async (req, user, { id }) => {
  const poId = req.nextUrl.searchParams.get("poId");
  if (!poId) throw badRequest("poId is required");
  await unlinkInvoicePo(id, poId, user);
  return { ok: true };
});
