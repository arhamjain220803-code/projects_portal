import { DeleteButton } from "@/components/Actions";
import Link from "next/link";
import { ActiveToggle, CapexBasisSetting, CategoryCreate, FormatCreate, StoreCreate, SubcategoryCreate, UserCreate, UserRow } from "@/components/forms/AdminForms";
import { Card, PageHeader, TableWrap } from "@/components/ui";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { listCategories, listFormats, listStores, listUsers } from "@/services/masters";
import { getCapexBasis } from "@/services/settings";

export const metadata = { title: "Admin & Masters" };

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requirePageUser("category:write");
  const isAdmin = can(user.role, "master:write");
  const { tab = isAdmin ? "stores" : "categories" } = await searchParams;
  const tabs = [
    ...(isAdmin ? [["stores", "Stores"], ["formats", "Project formats"]] : []),
    ["categories", "Categories & subcategories"],
    ...(isAdmin ? [["users", "Users & roles"], ["settings", "Settings"]] : []),
  ];

  return (
    <>
      <PageHeader title="Admin & master data" subtitle="Configurable masters - nothing here is hard-coded." />
      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map(([k, l]) => (
          <Link key={k} href={`?tab=${k}`} className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            {l}
          </Link>
        ))}
      </div>

      {tab === "stores" && isAdmin && <StoresTab />}
      {tab === "formats" && isAdmin && <FormatsTab />}
      {tab === "categories" && <CategoriesTab />}
      {tab === "users" && isAdmin && <UsersTab selfId={user.id} />}
      {tab === "settings" && isAdmin && <SettingsTab />}
    </>
  );
}

async function StoresTab() {
  const stores = await listStores(true);
  return (
    <Card title="Store master">
      <StoreCreate />
      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>City</th>
              <th>State</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {stores.map((s) => (
              <tr key={s.id}>
                <td className="font-mono">{s.code}</td>
                <td>{s.name}</td>
                <td>{s.city ?? "—"}</td>
                <td>{s.state ?? "—"}</td>
                <td>
                  <span className="flex items-center gap-2">
                    <ActiveToggle url={`/api/stores/${s.id}`} active={s.active} />
                    <DeleteButton small type="store" id={s.id} what={`store ${s.name}`} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
}

async function FormatsTab() {
  const formats = await listFormats(true);
  return (
    <Card title="Project formats">
      <FormatCreate />
      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Description</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {formats.map((f) => (
              <tr key={f.id}>
                <td>{f.name}</td>
                <td>{f.description ?? "—"}</td>
                <td>
                  <span className="flex items-center gap-2">
                    <ActiveToggle url={`/api/formats/${f.id}`} active={f.active} />
                    <DeleteButton small type="format" id={f.id} what={`format ${f.name}`} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
}

async function CategoriesTab() {
  const categories = await listCategories(true);
  return (
    <div className="space-y-4">
      <Card title="Add category">
        <CategoryCreate />
      </Card>
      {categories.map((c) => (
        <Card key={c.id} title={c.name} actions={
            <span className="flex items-center gap-2">
              <ActiveToggle url={`/api/categories/${c.id}`} active={c.active} />
              <DeleteButton small type="category" id={c.id} what={`category ${c.name} and its subcategories`} />
            </span>
          }>
          <div className="mb-3 flex flex-wrap gap-2">
            {c.subcategories.map((s) => (
              <span key={s.id} className="inline-flex items-center gap-1 rounded-full border border-slate-200 py-0.5 pl-3 pr-1 text-sm">
                <span className={s.active ? "" : "text-slate-400 line-through"}>{s.name}</span>
                <ActiveToggle url={`/api/subcategories/${s.id}`} active={s.active} />
                <DeleteButton small type="subcategory" id={s.id} what={`subcategory ${s.name}`} />
              </span>
            ))}
            {c.subcategories.length === 0 && <span className="text-sm text-amber-700">Every category needs at least one subcategory.</span>}
          </div>
          <SubcategoryCreate categoryId={c.id} />
        </Card>
      ))}
    </div>
  );
}

async function UsersTab({ selfId }: { selfId: string }) {
  const users = await listUsers();
  return (
    <Card title="Users & roles">
      <UserCreate />
      <TableWrap>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <UserRow key={u.id} user={u} self={u.id === selfId}>
                <td>{u.name}</td>
                <td>{u.email}</td>
              </UserRow>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
}

async function SettingsTab() {
  const basis = await getCapexBasis();
  return (
    <Card title="CAPEX calculation basis">
      <p className="mb-4 text-sm text-slate-600">
        Approved Project CAPEX is always the sum of <strong>approved</strong> invoices only. Choose which invoice amount is summed. (Pending business confirmation - see docs/CLARIFICATIONS.md #3.)
      </p>
      <CapexBasisSetting value={basis} />
    </Card>
  );
}
