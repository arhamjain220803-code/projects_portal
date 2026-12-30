"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Notice } from "@/components/Actions";
import { Field } from "@/components/ui";
import { api, formToObject } from "@/lib/client-api";
import { toDateInput } from "@/lib/format";
import { dateStr, findProjectByStore, moneyStr, type ReadFields } from "@/lib/prefill";
import { attachDocument, DocumentReader } from "./DocumentReader";

interface ProjectOpt {
  id: string;
  name: string;
  store: { name: string; code: string };
  categories: Array<{ id: string; category: { id: string; name: string; subcategories: Array<{ id: string; name: string }> } }>;
}

type Prefill = { piNumber?: string; piDate?: string; amount?: string; description?: string };

export function PiForm({ projects, initial }: { projects: ProjectOpt[]; initial: { projectId?: string; projectCategoryId?: string; subcategoryId?: string } }) {
  const router = useRouter();
  const [projectId, setProjectId] = useState(initial.projectId ?? "");
  const [pcId, setPcId] = useState(initial.projectCategoryId ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [prefill, setPrefill] = useState<Prefill>({});
  const [version, setVersion] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const project = projects.find((p) => p.id === projectId);
  const pc = project?.categories.find((c) => c.id === pcId);
  const cls = (k: keyof Prefill) => (prefill[k] ? "input input-prefilled" : "input");

  function onRead(f: ReadFields) {
    const next: Prefill = {};
    if (f.documentNumber) next.piNumber = f.documentNumber;
    if (dateStr(f.documentDate)) next.piDate = dateStr(f.documentDate);
    if (f.totalAmount !== null) next.amount = moneyStr(f.totalAmount);
    if (f.description) next.description = f.description.slice(0, 500);
    const n: string[] = [];
    if (!projectId) {
      const pid = findProjectByStore(projects, f.storeName);
      if (pid) {
        setProjectId(pid);
        setPcId("");
        n.push("Project was selected from the store named on the document - confirm it.");
      }
    }
    if (f.totalAmount === null) n.push("No total amount could be read - enter the PI amount.");
    setNotes(n);
    setPrefill(next);
    setVersion((v) => v + 1); // remount inputs so they show the new defaults
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const o = formToObject(e.currentTarget);
    try {
      const pi = await api<{ id: string; projectId: string }>("POST", "/api/pis", {
        projectId: o.projectId,
        projectCategoryId: o.projectCategoryId,
        subcategoryId: o.subcategoryId,
        piNumber: o.piNumber,
        piDate: o.piDate,
        amount: o.amount,
        description: o.description || null,
        startDate: o.startDate || null,
      });
      const w = await attachDocument(file, { docType: "PI", projectId: pi.projectId, piId: pi.id });
      if (w) {
        setWarning(w);
        setTimeout(() => router.push(`/pis/${pi.id}`), 3000);
      } else router.push(`/pis/${pi.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card card-pad space-y-5">
      {error && <Notice kind="error">{error}</Notice>}
      {warning && <Notice kind="warning">{warning}</Notice>}
      <DocumentReader kind="PI" file={file} onFile={setFile} onRead={onRead} notes={notes} />
      <div className="text-sm font-semibold text-slate-800">Step 2 · Check the details</div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Field label="Project *">
          <select
            name="projectId"
            required
            className="input"
            value={projectId}
            onChange={(e) => {
              setProjectId(e.target.value);
              setPcId("");
            }}
          >
            <option value="">Select project…</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.store.name} — {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Store">
          <input className="input" disabled value={project ? `${project.store.name} (${project.store.code})` : ""} readOnly />
        </Field>
        <div />
        <Field label="Category *" hint={project && project.categories.length === 0 ? "Enable categories on the project first" : undefined}>
          <select name="projectCategoryId" required className="input" value={pcId} onChange={(e) => setPcId(e.target.value)} disabled={!project}>
            <option value="">Select category…</option>
            {project?.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.category.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Subcategory *">
          <select name="subcategoryId" required className="input" defaultValue={initial.subcategoryId ?? ""} key={pcId} disabled={!pc}>
            <option value="">Select subcategory…</option>
            {pc?.category.subcategories.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <div />
        <Field label="PI number *">
          <input key={`n${version}`} name="piNumber" required className={cls("piNumber")} placeholder="e.g. PI/PUN/2026/001" defaultValue={prefill.piNumber} />
        </Field>
        <Field label="PI date *">
          <input key={`d${version}`} name="piDate" type="date" required className={cls("piDate")} defaultValue={prefill.piDate ?? toDateInput(new Date())} />
        </Field>
        <Field label="PI amount (₹) *">
          <input key={`a${version}`} name="amount" required inputMode="decimal" className={cls("amount")} placeholder="0.00" defaultValue={prefill.amount} />
        </Field>
        <Field label="PI start date">
          <input name="startDate" type="date" className="input" defaultValue={toDateInput(new Date())} />
        </Field>
        <Field label="Description" className="md:col-span-2">
          <input key={`x${version}`} name="description" className={cls("description")} defaultValue={prefill.description} />
        </Field>
      </div>
      <p className="text-xs text-slate-500">The PI is saved as Draft with the uploaded document attached. Submit it for approval from the PI page.</p>
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Create PI"}
        </button>
        <button type="button" className="btn-secondary" onClick={() => router.back()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
