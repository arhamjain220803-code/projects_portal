import { PiForm } from "@/components/forms/PiForm";
import { PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { projectHierarchy } from "@/services/lookups";

export const metadata = { title: "New PI" };

export default async function NewPiPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requirePageUser("txn:write");
  const sp = await searchParams;
  const projects = await projectHierarchy();
  return (
    <>
      <PageHeader title="New purchase indent" back={sp.projectId ? { href: `/projects/${sp.projectId}?tab=pis`, label: "Project" } : { href: "/pis", label: "Purchase indents" }} />
      <PiForm projects={projects} initial={{ projectId: sp.projectId, projectCategoryId: sp.projectCategoryId, subcategoryId: sp.subcategoryId }} />
    </>
  );
}
