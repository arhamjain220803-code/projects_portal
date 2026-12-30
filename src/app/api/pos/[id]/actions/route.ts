import { apiHandler } from "@/lib/auth";
import { statusActionSchema } from "@/lib/validation";
import { poAction } from "@/services/pos";

// Fine-grained permission (approve vs. submit) is enforced in the lifecycle service.
export const POST = apiHandler("project:view", async (req, user, { id }) => poAction(id, statusActionSchema.parse(await req.json()), user));
