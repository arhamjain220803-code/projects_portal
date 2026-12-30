import { apiHandler } from "@/lib/auth";
import { piUpdateSchema } from "@/lib/validation";
import { getPi, updatePi } from "@/services/pis";

export const GET = apiHandler("project:view", async (_req, _user, { id }) => getPi(id));
export const PATCH = apiHandler("txn:write", async (req, user, { id }) => updatePi(id, piUpdateSchema.parse(await req.json()), user));
