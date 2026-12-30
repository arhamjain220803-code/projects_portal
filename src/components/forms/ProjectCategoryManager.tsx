"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client-api";
import { Notice } from "@/components/Actions";

/** Add a category to a project, or create a brand-new subcategory under a category. */
export function AddProjectCategory({ projectId, available }: { projectId: string; available: Array<{ id: string; name: string }> }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  if (available.length === 0) return null;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setError(null);
        try {
          await api("POST", `/api/projects/${projectId}/categories`, { categoryId: fd.get("categoryId"), budget: fd.get("budget") || null });
          router.refresh();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed");
        }
      }}
    >
      {error && <div className="w-full"><Notice kind="error">{error}</Notice></div>}
      <label>
        <span className="label">Add category</span>
        <select name="categoryId" className="input" required>
          {available.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="label">Category budget (optional)</span>
        <input name="budget" inputMode="decimal" className="input w-40" />
      </label>
      <button className="btn-primary">Add</button>
    </form>
  );
}

export function AddSubcategory({ categoryId }: { categoryId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open)
    return (
      <button className="text-xs text-brand-600 hover:underline" onClick={() => setOpen(true)}>
        + New subcategory
      </button>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input className="input w-48" value={name} onChange={(e) => setName(e.target.value)} placeholder="Subcategory name" />
      <button
        className="btn-primary btn-sm"
        onClick={async () => {
          try {
            await api("POST", "/api/subcategories", { categoryId, name });
            setOpen(false);
            setName("");
            router.refresh();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Failed");
          }
        }}
      >
        Save
      </button>
      <button className="btn-secondary btn-sm" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
