import { PoForm } from "@/components/forms/PoForm";
import { PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const metadata = { title: "New PO" };

export default async function NewPoPage({ searchParams }: { searchParams: Promise<{ piId?: string }> }) {
  await requirePageUser("txn:write");
  const { piId } = await searchParams;
  const pis = await prisma.purchaseIndent.findMany({
    where: { status: { notIn: ["CANCELLED", "REJECTED"] }, project: { status: { notIn: ["CANCELLED"] } } },
    include: { project: { include: { store: true } }, subcategory: true, projectCategory: { include: { category: true } } },
    orderBy: { piDate: "desc" },
  });
  return (
    <>
      <PageHeader title="New purchase order" back={piId ? { href: `/pis/${piId}`, label: "PI" } : { href: "/pos", label: "Purchase orders" }} />
      <PoForm
        initialPiId={piId}
        pis={pis.map((p) => ({
          id: p.id,
          piNumber: p.piNumber,
          amount: p.amount.toString(),
          label: `${p.piNumber} · ${p.project.store.name} · ${p.projectCategory.category.name} / ${p.subcategory.name}`,
        }))}
      />
    </>
  );
}
