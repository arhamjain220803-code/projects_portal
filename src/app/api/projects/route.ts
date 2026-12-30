import { apiHandler } from "@/lib/auth";
import { parseFilters, projectSchema } from "@/lib/validation";
import { createProject, listProjectsWithTotals } from "@/services/projects";

export const GET = apiHandler("project:view", async (req) => {
  const { rows, basis } = await listProjectsWithTotals(parseFilters(req.nextUrl.searchParams));
  return { basis, projects: rows };
});
export const POST = apiHandler("project:write", async (req, user) => createProject(projectSchema.parse(await req.json()), user));
