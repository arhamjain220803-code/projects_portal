import { apiHandler } from "@/lib/auth";
import { subcategorySchema } from "@/lib/validation";
import { createSubcategory } from "@/services/masters";

export const POST = apiHandler("category:write", async (req, user) => createSubcategory(subcategorySchema.parse(await req.json()), user));
