import { AuditTable } from "@/components/Tables";
import { Card, PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { plain } from "@/lib/format";

export const metadata = { title: "Audit Log" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string }> }) {
  await requirePageUser("audit:view");
  const { action } = await searchParams;
  const rows = await prisma.auditLog.findMany({
    where: action ? { action: { contains: action.toUpperCase() } } : {},
    include: { user: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every financial change, approval and critical action, with the user and before/after snapshot (latest 500)." />
      <form className="mb-4 flex max-w-md gap-2">
        <input name="action" defaultValue={action} className="input" placeholder="Filter by action, e.g. APPROVED, PAYMENT" />
        <button className="btn-secondary">Filter</button>
      </form>
      <Card>
        <AuditTable rows={plain(rows)} />
      </Card>
    </>
  );
}
