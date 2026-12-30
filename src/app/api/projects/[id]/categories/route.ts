import { apiHandler } from "@/lib/auth";
import { projectCategorySchema } from "@/lib/validation";
import { addProjectCategory } from "@/services/projects";

export const POST = apiHandler("category:write", async (req, user, { id }) => addProjectCategory(id, projectCategorySchema.parse(await req.json()), user));
