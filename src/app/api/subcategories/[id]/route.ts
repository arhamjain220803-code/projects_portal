import { apiHandler } from "@/lib/auth";
import { subcategorySchema } from "@/lib/validation";
import { updateSubcategory } from "@/services/masters";

export const PATCH = apiHandler("category:write", async (req, user, { id }) =>
  updateSubcategory(id, subcategorySchema.pick({ name: true, active: true }).partial().parse(await req.json()), user),
);
