import { apiHandler } from "@/lib/auth";
import { emailVerifySchema } from "@/lib/validation";
import { unlinkEmail, verifyEmail } from "@/services/emails";

export const PATCH = apiHandler("email:verify", async (req, user, { id }) => verifyEmail(id, emailVerifySchema.parse(await req.json()).status, user));
export const DELETE = apiHandler("email:link", async (_req, user, { id }) => {
  await unlinkEmail(id, user);
  return { ok: true };
});
