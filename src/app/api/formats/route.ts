import { apiHandler } from "@/lib/auth";
import { formatSchema } from "@/lib/validation";
import { createFormat, listFormats } from "@/services/masters";

export const GET = apiHandler("project:view", async (req) => listFormats(req.nextUrl.searchParams.get("all") === "1"));
export const POST = apiHandler("master:write", async (req, user) => createFormat(formatSchema.parse(await req.json()), user));
