import { apiHandler } from "@/lib/auth";
import { parseFilters, piSchema } from "@/lib/validation";
import { piWhere } from "@/services/dashboard";
import { createPi, listPis } from "@/services/pis";

export const GET = apiHandler("project:view", async (req) => listPis(piWhere(parseFilters(req.nextUrl.searchParams))));
export const POST = apiHandler("txn:write", async (req, user) => createPi(piSchema.parse(await req.json()), user));
