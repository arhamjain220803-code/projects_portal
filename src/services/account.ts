import bcrypt from "bcryptjs";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { badRequest, notFound } from "@/lib/errors";

/** Password rule shown to users: at least 10 characters with a letter and a number. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return "The new password must be at least 10 characters long.";
  if (!/[a-z]/i.test(pw) || !/\d/.test(pw)) return "The new password must contain at least one letter and one number.";
  return null;
}

/** A signed-in user changes their own password (also clears a temporary password). */
export async function changeOwnPassword(userId: string, currentPassword: string, newPassword: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw notFound("User");
  if (!(await bcrypt.compare(currentPassword ?? "", user.passwordHash))) throw badRequest("The current password is not correct.");
  const problem = passwordProblem(newPassword ?? "");
  if (problem) throw badRequest(problem);
  if (await bcrypt.compare(newPassword, user.passwordHash)) throw badRequest("The new password must be different from the current one.");
  const passwordHash = await bcrypt.hash(newPassword, 10);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false } });
    await audit(tx, { userId, action: "USER_PASSWORD_CHANGED", entityType: "USER", entityId: userId });
  });
  return { ok: true };
}
