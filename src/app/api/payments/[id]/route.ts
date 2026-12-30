import { apiHandler } from "@/lib/auth";
import { deletePayment } from "@/services/payments";

/** Reverse (delete) a recorded payment - requires ?reason=... and is fully audited. */
export const DELETE = apiHandler("payment:write", async (req, user, { id }) => deletePayment(id, req.nextUrl.searchParams.get("reason"), user));
