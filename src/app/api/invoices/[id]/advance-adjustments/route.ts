import { apiHandler } from "@/lib/auth";
import { advanceAdjustSchema } from "@/lib/validation";
import { adjustAdvance, availableAdvances } from "@/services/payments";

/** Advances on this invoice's POs that still have an open balance. */
export const GET = apiHandler("project:view", async (_req, _user, { id }) => availableAdvances(id));

/** Apply (part of) a PO advance to this approved invoice. */
export const POST = apiHandler("payment:write", async (req, user, { id }) => adjustAdvance(id, advanceAdjustSchema.parse(await req.json()), user));
