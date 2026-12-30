"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Notice } from "@/components/Actions";
import { Field } from "@/components/ui";
import { api, formToObject } from "@/lib/client-api";
import { PROJECT_STATUSES, STATUS_LABELS } from "@/lib/constants";
import { toDateInput } from "@/lib/format";

interface Props {
  stores: Array<{ id: string; name: string; code: string }>;
  formats: Array<{ id: string; name: string }>;
  users: Array<{ id: string; name: string }>;
  categories?: Array<{ id: string; name: string }>;
  project?: { id: string; name: string; storeId: string; formatId: string | null; startDate: string; description: string | null; budget: string | null; ownerId: string | null; status: string };
}

export function ProjectForm({ stores, formats, users, categories, project }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [storeId, setStoreId] = useState(project?.storeId ?? "");
  const store = stores.find((s) => s.id === storeId);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const o = formToObject(e.currentTarget);
    const body = {
      name: o.name,
      storeId: o.storeId,
      formatId: o.formatId || null,
      startDate: o.startDate,
      description: o.description || null,
      budget: o.budget || null,
      ownerId: o.ownerId || null,
      status: o.status,
      ...(project ? {} : { categoryIds: new FormData(e.currentTarget).getAll("categoryIds") }),
    };
    try {
      if (project) {
        await api("PATCH", `/api/projects/${project.id}`, body);
        router.push(`/projects/${project.id}`);
      } else {
        const p = await api<{ id: string }>("POST", "/api/projects", body);
        router.push(`/projects/${p.id}`);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card card-pad space-y-5">
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Field label="Project name *">
          <input name="name" required className="input" defaultValue={project?.name} placeholder="e.g. Pune Store Fit-out" />
        </Field>
        <Field label="Store name *" hint="From the store master (Admin → Stores)">
          <select name="storeId" required className="input" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
            <option value="">Select store…</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Store code">
          <input className="input" value={store?.code ?? ""} disabled readOnly />
        </Field>
        <Field label="Project start date *">
          <input name="startDate" type="date" required className="input" defaultValue={toDateInput(project?.startDate ?? new Date())} />
        </Field>
        <Field label="Project format" hint="Configurable in Admin → Formats">
          <select name="formatId" className="input" defaultValue={project?.formatId ?? ""}>
            <option value="">—</option>
            {formats.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Project budget (₹)" hint="Optional">
          <input name="budget" inputMode="decimal" className="input" defaultValue={project?.budget ?? ""} placeholder="e.g. 2500000" />
        </Field>
        <Field label="Project owner">
          <select name="ownerId" className="input" defaultValue={project?.ownerId ?? ""}>
            <option value="">—</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Project status *">
          <select name="status" className="input" defaultValue={project?.status ?? "PLANNED"}>
            {PROJECT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Project description" className="md:col-span-2 lg:col-span-3">
          <textarea name="description" rows={3} className="input" defaultValue={project?.description ?? ""} />
        </Field>
      </div>

      {categories && (
        <div>
          <div className="label">Expense categories for this project</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {categories.map((c) => (
              <label key={c.id} className="flex items-center gap-2 rounded border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50">
                <input type="checkbox" name="categoryIds" value={c.id} defaultChecked /> {c.name}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-slate-500">You can add or remove categories later from the project workspace.</p>
        </div>
      )}

      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>
          {busy ? "Saving…" : project ? "Save changes" : "Create project"}
        </button>
        <button type="button" className="btn-secondary" onClick={() => router.back()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
