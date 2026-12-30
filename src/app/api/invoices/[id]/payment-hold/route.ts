import { apiHandler } from "@/lib/auth";
import { paymentHoldSchema } from "@/lib/validation";
import { setPaymentHold } from "@/services/payments";

export const POST = apiHandler("payment:write", async (req, user, { id }) => {
  const { onHold, remarks } = paymentHoldSchema.parse(await req.json());
  return { paymentStatus: await setPaymentHold(id, onHold, remarks, user) };
});
