import { notFound } from "next/navigation";
import { ProjectForm } from "@/components/forms/ProjectForm";
import { PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { listFormats, listStores, listUsers } from "@/services/masters";

export default async function EditProjectPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageUser("project:write");
  const { id } = await params;
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) notFound();
  const [stores, formats, users] = await Promise.all([listStores(true), listFormats(true), listUsers()]);
  return (
    <>
      <PageHeader title={`Edit ${project.name}`} back={{ href: `/projects/${id}`, label: project.name }} />
      <ProjectForm
        stores={stores.map((s) => ({ id: s.id, name: s.name, code: s.code }))}
        formats={formats.map((f) => ({ id: f.id, name: f.name }))}
        users={users.map((u) => ({ id: u.id, name: u.name }))}
        project={{
          id: project.id,
          name: project.name,
          storeId: project.storeId,
          formatId: project.formatId,
          startDate: project.startDate.toISOString(),
          description: project.description,
          budget: project.budget?.toString() ?? null,
          ownerId: project.ownerId,
          status: project.status,
        }}
      />
    </>
  );
}
