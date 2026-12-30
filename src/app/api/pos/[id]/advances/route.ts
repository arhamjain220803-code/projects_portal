import { apiHandler } from "@/lib/auth";
import { paymentSchema } from "@/lib/validation";
import { addAdvance } from "@/services/payments";

/** Record an advance payment against an approved PO (before the tax invoice). Never affects CAPEX. */
export const POST = apiHandler("payment:write", async (req, user, { id }) => addAdvance(id, paymentSchema.parse(await req.json()), user));
