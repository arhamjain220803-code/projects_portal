import { apiHandler } from "@/lib/auth";
import { changeOwnPassword } from "@/services/account";

/** POST {currentPassword, newPassword}: change your own password. */
export const POST = apiHandler(null, async (req, user) => {
  const body = (await req.json().catch(() => ({}))) as { currentPassword?: string; newPassword?: string };
  return changeOwnPassword(user.id, String(body.currentPassword ?? ""), String(body.newPassword ?? ""));
});
