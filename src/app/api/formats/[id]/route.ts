import { apiHandler } from "@/lib/auth";
import { formatSchema } from "@/lib/validation";
import { updateFormat } from "@/services/masters";

export const PATCH = apiHandler("master:write", async (req, user, { id }) => updateFormat(id, formatSchema.partial().parse(await req.json()), user));
