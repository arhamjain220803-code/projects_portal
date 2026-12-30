import { apiHandler } from "@/lib/auth";
import { categorySchema } from "@/lib/validation";
import { createCategory, listCategories } from "@/services/masters";

export const GET = apiHandler("project:view", async (req) => listCategories(req.nextUrl.searchParams.get("all") === "1"));
export const POST = apiHandler("category:write", async (req, user) => createCategory(categorySchema.parse(await req.json()), user));
