import { apiHandler } from "@/lib/auth";
import { storeSchema } from "@/lib/validation";
import { createStore, listStores } from "@/services/masters";

export const GET = apiHandler("project:view", async (req) => listStores(req.nextUrl.searchParams.get("all") === "1"));
export const POST = apiHandler("master:write", async (req, user) => createStore(storeSchema.parse(await req.json()), user));
