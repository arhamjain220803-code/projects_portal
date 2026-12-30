import { InvoiceForm } from "@/components/forms/InvoiceForm";
import { PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { invoiceablePos } from "@/services/lookups";

export const metadata = { title: "New Tax Invoice" };

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<{ poId?: string }> }) {
  await requirePageUser("txn:write");
  const { poId } = await searchParams;
  const pos = await invoiceablePos();
  return (
    <>
      <PageHeader title="Upload tax invoice" back={poId ? { href: `/pos/${poId}`, label: "PO" } : { href: "/invoices", label: "Tax invoices" }} />
      <InvoiceForm
        initialPoId={poId}
        pos={pos.map((p) => ({
          id: p.id,
          poNumber: p.poNumber,
          vendorName: p.vendorName,
          amount: p.amount.toString(),
          projectId: p.projectId,
          projectName: p.project.name,
          piNumber: p.pi.piNumber,
          subKey: `${p.pi.projectCategoryId}:${p.pi.subcategoryId}`,
          subLabel: `${p.pi.projectCategory.category.name} / ${p.pi.subcategory.name}`,
        }))}
      />
    </>
  );
}
