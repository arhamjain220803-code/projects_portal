import { apiHandler } from "@/lib/auth";
import { parseFilters, poSchema } from "@/lib/validation";
import { poWhere } from "@/services/dashboard";
import { createPo, listPos } from "@/services/pos";

export const GET = apiHandler("project:view", async (req) => {
  const sp = req.nextUrl.searchParams;
  const where = poWhere(parseFilters(sp));
  if (sp.get("piId")) where.piId = sp.get("piId")!;
  return listPos(where);
});
export const POST = apiHandler("txn:write", async (req, user) => createPo(poSchema.parse(await req.json()), user));
