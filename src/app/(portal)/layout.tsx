import { Shell } from "@/components/Shell";
import { requirePageUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  return <Shell user={{ name: user.name, role: user.role }}>{children}</Shell>;
}
