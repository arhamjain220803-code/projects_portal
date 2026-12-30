import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { PasswordForm } from "./PasswordForm";

export const dynamic = "force-dynamic";

export default async function ChangePasswordPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <PasswordForm name={user.name} forced={user.mustChangePassword} />
    </div>
  );
}
