/** Temporary passwords and changing your own password. */
import bcrypt from "bcryptjs";
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { changeOwnPassword } from "@/services/account";
import { createUser, updateUser } from "@/services/masters";

describe("passwords", () => {
  it("Admin-created users must change their temporary password, and can", async () => {
    const admin = await prisma.user.create({ data: { email: "acc-admin@x.com", name: "Admin", role: "ADMIN", passwordHash: "x" } });
    const u = await createUser({ email: "acc-new@x.com", name: "New Person", role: "FINANCE", password: "Temp12345" }, { id: admin.id, role: "ADMIN" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).mustChangePassword).toBe(true);

    await expect(changeOwnPassword(u.id, "wrong", "NewPassword1")).rejects.toThrow(/current password/);
    await expect(changeOwnPassword(u.id, "Temp12345", "short1")).rejects.toThrow(/10 characters/);
    await expect(changeOwnPassword(u.id, "Temp12345", "onlyletterspassword")).rejects.toThrow(/letter and one number/);
    await changeOwnPassword(u.id, "Temp12345", "MyOwnPass2026");

    const after = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(after.mustChangePassword).toBe(false);
    expect(await bcrypt.compare("MyOwnPass2026", after.passwordHash)).toBe(true);
    expect(await prisma.auditLog.count({ where: { entityId: u.id, action: "USER_PASSWORD_CHANGED" } })).toBe(1);

    // an Admin password reset makes it temporary again
    await updateUser(u.id, { password: "ResetTemp99" }, { id: admin.id, role: "ADMIN" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).mustChangePassword).toBe(true);
  });
});
