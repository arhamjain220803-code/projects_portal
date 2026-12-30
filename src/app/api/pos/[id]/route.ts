import { apiHandler } from "@/lib/auth";
import { poUpdateSchema } from "@/lib/validation";
import { getPo, updatePo } from "@/services/pos";

export const GET = apiHandler("project:view", async (_req, _user, { id }) => getPo(id));
export const PATCH = apiHandler("txn:write", async (req, user, { id }) => updatePo(id, poUpdateSchema.parse(await req.json()), user));
