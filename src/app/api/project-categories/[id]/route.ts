import { apiHandler } from "@/lib/auth";
import { projectCategorySchema } from "@/lib/validation";
import { removeProjectCategory, updateProjectCategoryBudget } from "@/services/projects";

export const PATCH = apiHandler("category:write", async (req, user, { id }) => {
  const { budget } = projectCategorySchema.pick({ budget: true }).parse(await req.json());
  return updateProjectCategoryBudget(id, budget, user);
});
export const DELETE = apiHandler("category:write", async (_req, user, { id }) => removeProjectCategory(id, user));
