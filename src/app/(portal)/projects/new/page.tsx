import { ProjectForm } from "@/components/forms/ProjectForm";
import { PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { listCategories, listFormats, listStores, listUsers } from "@/services/masters";

export const metadata = { title: "New Project" };

export default async function NewProjectPage() {
  await requirePageUser("project:write");
  const [stores, formats, users, categories] = await Promise.all([listStores(), listFormats(), listUsers(), listCategories()]);
  return (
    <>
      <PageHeader title="New project" back={{ href: "/projects", label: "Projects" }} />
      <ProjectForm
        stores={stores.map((s) => ({ id: s.id, name: s.name, code: s.code }))}
        formats={formats.map((f) => ({ id: f.id, name: f.name }))}
        users={users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }))}
        categories={categories.map((c) => ({ id: c.id, name: c.name }))}
      />
    </>
  );
}
