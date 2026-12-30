import { apiHandler } from "@/lib/auth";
import { storeSchema } from "@/lib/validation";
import { updateStore } from "@/services/masters";

export const PATCH = apiHandler("master:write", async (req, user, { id }) => updateStore(id, storeSchema.partial().parse(await req.json()), user));
