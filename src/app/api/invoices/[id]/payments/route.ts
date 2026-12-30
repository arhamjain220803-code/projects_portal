import { apiHandler } from "@/lib/auth";
import { paymentSchema } from "@/lib/validation";
import { addPayment } from "@/services/payments";

export const POST = apiHandler("payment:write", async (req, user, { id }) => addPayment(id, paymentSchema.parse(await req.json()), user));
