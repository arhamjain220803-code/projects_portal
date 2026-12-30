import { apiHandler } from "@/lib/auth";
import { userCreateSchema } from "@/lib/validation";
import { createUser, listUsers } from "@/services/masters";

// Any signed-in user may list users (needed for the Project Owner picker); only Admin can create.
export const GET = apiHandler("project:view", async () => listUsers());
export const POST = apiHandler("user:manage", async (req, user) => createUser(userCreateSchema.parse(await req.json()), user));
