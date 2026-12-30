import { apiHandler } from "@/lib/auth";
import { categorySchema } from "@/lib/validation";
import { updateCategory } from "@/services/masters";

export const PATCH = apiHandler("category:write", async (req, user, { id }) => updateCategory(id, categorySchema.partial().parse(await req.json()), user));
