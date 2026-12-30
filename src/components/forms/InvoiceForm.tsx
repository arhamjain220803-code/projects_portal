"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Notice } from "@/components/Actions";
import { Field } from "@/components/ui";
import { api, formToObject } from "@/lib/client-api";
import { fmtMoney, toDateInput } from "@/lib/format";
import { dateStr, findByRef, invoiceAmounts, type ReadFields } from "@/lib/prefill";
import { attachDocument, DocumentReader } from "./DocumentReader";

type Prefill = { invoiceNumber?: string; invoiceDate?: string; vendorName?: string };

interface PoOpt {
  id: string;
  poNumber: string;
  vendorName: string;
  amount: string;
  projectId: string;
  projectName: string;
  piNumber: string;
  subKey: string; // projectCategoryId:subcategoryId
  subLabel: string;
}

export function InvoiceForm({ pos, initialPoId }: { pos: PoOpt[]; initialPoId?: string }) {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>(initialPoId ? [initialPoId] : []);
  const [taxable, setTaxable] = useState("");
  const [gst, setGst] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [prefill, setPrefill] = useState<Prefill>({});
  const [filledAmounts, setFilledAmounts] = useState(false);
  const [version, setVersion] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const cls = (k: keyof Prefill) => (prefill[k] ? "input input-prefilled" : "input");

  function onRead(f: ReadFields) {
    const next: Prefill = {};
    if (f.documentNumber) next.invoiceNumber = f.documentNumber;
    if (dateStr(f.documentDate)) next.invoiceDate = dateStr(f.documentDate);
    if (f.vendorName) next.vendorName = f.vendorName;
    const amounts = invoiceAmounts(f);
    const n = [...amounts.warnings];
    setTaxable(amounts.taxable);
    setGst(amounts.gst);
    setFilledAmounts(!!(amounts.taxable || amounts.gst));
    if (!amounts.taxable && !amounts.gst) n.push("No amounts could be read - enter taxable and GST amounts.");
    if (f.referenceNumber) {
      const match = findByRef(pos, (p) => p.poNumber, f.referenceNumber);
      if (match && !selected.includes(match)) {
        if (selected.length === 0) {
          setSelected([match]);
          n.push(`PO ${pos.find((p) => p.id === match)?.poNumber} was ticked from the reference on the invoice.`);
        } else n.push(`The invoice quotes PO "${f.referenceNumber}", which is not among the ticked POs.`);
      } else if (!match) n.push(`The invoice quotes PO "${f.referenceNumber}", which does not match an open PO.`);
    }
    setNotes(n);
    setPrefill(next);
    setVersion((v) => v + 1);
  }

  const first = pos.find((p) => p.id === selected[0]);
  // Once one PO is chosen, only POs from the same project + subcategory can be added (keeps CAPEX attribution unambiguous).
  const eligible = useMemo(() => (first ? pos.filter((p) => p.projectId === first.projectId && p.subKey === first.subKey) : pos), [first, pos]);
  const total = (Number(taxable || 0) + Number(gst || 0)).toFixed(2);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (selected.length === 0) {
      setError("Select at least one PO");
      return;
    }
    setBusy(true);
    setError(null);
    const form = e.currentTarget;
    const o = formToObject(form);
    try {
      const allocations: Record<string, string | null> = {};
      if (selected.length > 1) for (const id of selected) allocations[id] = o[`alloc_${id}`] || null;
      const res = await api<{ invoice: { id: string; projectId: string }; warnings: string[] }>("POST", "/api/invoices", {
        poIds: selected,
        allocations,
        invoiceNumber: o.invoiceNumber,
        invoiceDate: o.invoiceDate,
        vendorName: o.vendorName,
        taxableAmount: o.taxableAmount,
        gstAmount: o.gstAmount,
        totalAmount: o.totalAmount,
        remarks: o.remarks || null,
        startDate: o.startDate || null,
      });
      // Attach the invoice document, then run matching (AI if enabled, rule-based otherwise).
      const extra: string[] = [];
      const uploadWarning = await attachDocument(file, { docType: "INVOICE", projectId: res.invoice.projectId, invoiceId: res.invoice.id });
      if (uploadWarning) extra.push(uploadWarning);
      try {
        await api("POST", `/api/invoices/${res.invoice.id}/match`, {});
      } catch {
        /* matching can be re-run from the invoice page */
      }
      const all = [...res.warnings, ...extra];
      if (all.length) {
        setWarnings(all);
        setTimeout(() => router.push(`/invoices/${res.invoice.id}`), 3000);
      } else router.push(`/invoices/${res.invoice.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card card-pad space-y-5">
      {error && <Notice kind="error">{error}</Notice>}
      {warnings.length > 0 && <Notice kind="warning">Saved. Please review: {warnings.join(" ")}</Notice>}
      <DocumentReader kind="INVOICE" file={file} onFile={setFile} onRead={onRead} notes={notes} />
      <div className="text-sm font-semibold text-slate-800">Step 2 · Check the details</div>

      <div>
        <div className="label">Linked PO(s) *</div>
        <div className="max-h-56 space-y-1 overflow-auto rounded-md border border-slate-200 p-2">
          {eligible.map((p) => (
            <label key={p.id} className="flex items-start gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-50">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={selected.includes(p.id)}
                onChange={(e) => setSelected((s) => (e.target.checked ? [...s, p.id] : s.filter((x) => x !== p.id)))}
              />
              <span>
                <span className="font-medium">{p.poNumber}</span> · {p.vendorName} · {fmtMoney(p.amount)}
                <span className="block text-xs text-slate-500">
                  {p.projectName} · PI {p.piNumber} · {p.subLabel}
                </span>
              </span>
            </label>
          ))}
          {eligible.length === 0 && <div className="p-2 text-sm text-slate-500">No open POs available.</div>}
        </div>
        {first && <p className="mt-1 text-xs text-slate-500">Only POs from the same project and subcategory can be combined on one invoice.</p>}
      </div>

      {selected.length > 1 && (
        <div>
          <div className="label">Amount allocated to each PO (optional, informational)</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {selected.map((id) => (
              <Field key={id} label={pos.find((p) => p.id === id)?.poNumber ?? id}>
                <input name={`alloc_${id}`} inputMode="decimal" className="input" />
              </Field>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Field label="Invoice number *">
          <input key={`n${version}`} name="invoiceNumber" required className={cls("invoiceNumber")} defaultValue={prefill.invoiceNumber} />
        </Field>
        <Field label="Invoice date *">
          <input key={`d${version}`} name="invoiceDate" type="date" required className={cls("invoiceDate")} defaultValue={prefill.invoiceDate ?? toDateInput(new Date())} />
        </Field>
        <Field label="Vendor name *">
          <input name="vendorName" required className={cls("vendorName")} defaultValue={prefill.vendorName ?? first?.vendorName ?? ""} key={`${first?.id}-${version}`} />
        </Field>
        <Field label="Invoice amount - taxable (₹) *">
          <input name="taxableAmount" required inputMode="decimal" className={filledAmounts ? "input input-prefilled" : "input"} value={taxable} onChange={(e) => setTaxable(e.target.value)} />
        </Field>
        <Field label="GST amount (₹) *">
          <input name="gstAmount" required inputMode="decimal" className={filledAmounts ? "input input-prefilled" : "input"} value={gst} onChange={(e) => setGst(e.target.value)} />
        </Field>
        <Field label="Invoice net value (₹) *" hint="Taxable + GST">
          <input name="totalAmount" required inputMode="decimal" className="input bg-slate-50" value={total} readOnly />
        </Field>
        <Field label="Invoice start date">
          <input name="startDate" type="date" className="input" defaultValue={toDateInput(new Date())} />
        </Field>
        <Field label="Remarks" className="md:col-span-3">
          <input name="remarks" className="input" />
        </Field>
      </div>
      <p className="text-xs text-slate-500">The invoice is saved as Draft and does not count towards CAPEX until a Finance user approves it.</p>
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>
          {busy ? "Saving & matching…" : "Save invoice"}
        </button>
        <button type="button" className="btn-secondary" onClick={() => router.back()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
