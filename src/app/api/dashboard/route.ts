import { apiHandler } from "@/lib/auth";
import { parseFilters } from "@/lib/validation";
import { getDashboard } from "@/services/dashboard";

export const GET = apiHandler("project:view", async (req) => getDashboard(parseFilters(req.nextUrl.searchParams)));
