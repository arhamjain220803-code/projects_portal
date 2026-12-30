import { apiHandler } from "@/lib/auth";
import { projectUpdateSchema } from "@/lib/validation";
import { getProjectWorkspace, updateProject } from "@/services/projects";

export const GET = apiHandler("project:view", async (_req, _user, { id }) => {
  const ws = await getProjectWorkspace(id);
  return {
    ...ws,
    breakdown: { basis: ws.breakdown.basis, byCategory: Object.fromEntries(ws.breakdown.byCategory), bySubcategory: Object.fromEntries(ws.breakdown.bySubcategory) },
  };
});
export const PATCH = apiHandler("project:write", async (req, user, { id }) => updateProject(id, projectUpdateSchema.parse(await req.json()), user));
