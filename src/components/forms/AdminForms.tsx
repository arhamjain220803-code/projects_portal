"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Notice } from "@/components/Actions";
import { api } from "@/lib/client-api";
import { ROLE_LABELS, ROLES } from "@/lib/constants";

/** Generic inline "create" form for master data. */
function CreateForm({ url, fields, submitLabel, extra }: { url: string; fields: Array<{ name: string; label: string; required?: boolean; type?: string; options?: Array<[string, string]> }>; submitLabel: string; extra?: Record<string, unknown> }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mb-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const fd = new FormData(e.currentTarget);
        const body: Record<string, unknown> = { ...extra };
        for (const f of fields) body[f.name] = (fd.get(f.name) as string) || null;
        try {
          await api("POST", url, body);
          (e.target as HTMLFormElement).reset();
          router.refresh();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex flex-wrap items-end gap-2">
        {fields.map((f) => (
          <label key={f.name} className="min-w-[10rem] flex-1">
            <span className="label">
              {f.label}
              {f.required && " *"}
            </span>
            {f.options ? (
              <select name={f.name} className="input" required={f.required}>
                {f.options.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            ) : (
              <input name={f.name} type={f.type ?? "text"} className="input" required={f.required} />
            )}
          </label>
        ))}
        <button className="btn-primary" disabled={busy}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

export function ActiveToggle({ url, active }: { url: string; active: boolean }) {
  const router = useRouter();
  return (
    <button
      className={`btn-sm btn ${active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
      onClick={async () => {
        try {
          await api("PATCH", url, { active: !active });
          router.refresh();
        } catch (e) {
          window.alert(e instanceof Error ? e.message : "Failed");
        }
      }}
    >
      {active ? "Active" : "Inactive"}
    </button>
  );
}

export function StoreCreate() {
  return (
    <CreateForm
      url="/api/stores"
      submitLabel="Add store"
      fields={[
        { name: "code", label: "Store code", required: true },
        { name: "name", label: "Store name", required: true },
        { name: "city", label: "City" },
        { name: "state", label: "State" },
      ]}
    />
  );
}

export function FormatCreate() {
  return <CreateForm url="/api/formats" submitLabel="Add format" fields={[{ name: "name", label: "Format name", required: true }, { name: "description", label: "Description" }]} />;
}

export function CategoryCreate() {
  return <CreateForm url="/api/categories" submitLabel="Add category" fields={[{ name: "name", label: "Category name", required: true }, { name: "description", label: "Description" }]} />;
}

export function SubcategoryCreate({ categoryId }: { categoryId: string }) {
  return <CreateForm url="/api/subcategories" submitLabel="Add" extra={{ categoryId }} fields={[{ name: "name", label: "New subcategory", required: true }]} />;
}

export function UserCreate() {
  return (
    <CreateForm
      url="/api/users"
      submitLabel="Add user"
      fields={[
        { name: "name", label: "Name", required: true },
        { name: "email", label: "Email", required: true, type: "email" },
        { name: "role", label: "Role", required: true, options: ROLES.map((r) => [r, ROLE_LABELS[r]]) },
        { name: "password", label: "Initial password (min 8)", required: true, type: "password" },
      ]}
    />
  );
}

export function UserRow({ user, self, children }: { user: { id: string; role: string; active: boolean }; self: boolean; children: ReactNode }) {
  const router = useRouter();
  const patch = async (body: Record<string, unknown>) => {
    try {
      await api("PATCH", `/api/users/${user.id}`, body);
      router.refresh();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Failed");
    }
  };
  return (
    <tr>
      {children}
      <td>
        <select className="input py-1" value={user.role} disabled={self} onChange={(e) => patch({ role: e.target.value })}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </td>
      <td>
        <button className={`btn-sm btn ${user.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`} disabled={self} onClick={() => patch({ active: !user.active })}>
          {user.active ? "Active" : "Inactive"}
        </button>
      </td>
      <td>
        <button
          className="btn-secondary btn-sm"
          onClick={() => {
            const pw = window.prompt("New password (min 8 characters):");
            if (pw) void patch({ password: pw });
          }}
        >
          Reset password
        </button>
      </td>
    </tr>
  );
}

export function CapexBasisSetting({ value }: { value: string }) {
  const router = useRouter();
  const [v, setV] = useState(value);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      {msg && <Notice kind="success">{msg}</Notice>}
      <label className="flex items-start gap-2 text-sm">
        <input type="radio" name="basis" checked={v === "TOTAL"} onChange={() => setV("TOTAL")} className="mt-1" />
        <span>
          <strong>Invoice net value (incl. GST)</strong> — CAPEX = taxable amount + GST
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="radio" name="basis" checked={v === "TAXABLE"} onChange={() => setV("TAXABLE")} className="mt-1" />
        <span>
          <strong>Taxable value (excl. GST)</strong> — use when GST input credit is claimed and should not be capitalised
        </span>
      </label>
      <button
        className="btn-primary"
        disabled={v === value}
        onClick={async () => {
          await api("PUT", "/api/settings", { capexBasis: v });
          setMsg("Saved. All CAPEX figures now use the new basis.");
          router.refresh();
        }}
      >
        Save
      </button>
    </div>
  );
}
