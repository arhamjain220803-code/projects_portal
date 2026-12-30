import { apiHandler } from "@/lib/auth";
import { userUpdateSchema } from "@/lib/validation";
import { updateUser } from "@/services/masters";

export const PATCH = apiHandler("user:manage", async (req, user, { id }) => updateUser(id, userUpdateSchema.parse(await req.json()), user));
