"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Notice } from "@/components/Actions";
import { Field } from "@/components/ui";
import { api, formToObject } from "@/lib/client-api";
import { fmtMoney, toDateInput } from "@/lib/format";
import { dateStr, findByRef, moneyStr, type ReadFields } from "@/lib/prefill";
import { attachDocument, DocumentReader } from "./DocumentReader";

interface PiOpt {
  id: string;
  piNumber: string;
  amount: string;
  label: string;
}

type Prefill = { poNumber?: string; poDate?: string; vendorName?: string; amount?: string; gstAmount?: string; description?: string };

export function PoForm({ pis, initialPiId }: { pis: PiOpt[]; initialPiId?: string }) {
  const router = useRouter();
  const [piId, setPiId] = useState(initialPiId ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [prefill, setPrefill] = useState<Prefill>({});
  const [version, setVersion] = useState(0);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const pi = pis.find((p) => p.id === piId);
  const cls = (k: keyof Prefill) => (prefill[k] ? "input input-prefilled" : "input");

  function onRead(f: ReadFields) {
    const next: Prefill = {};
    if (f.documentNumber) next.poNumber = f.documentNumber;
    if (dateStr(f.documentDate)) next.poDate = dateStr(f.documentDate);
    if (f.vendorName) next.vendorName = f.vendorName;
    if (f.totalAmount !== null) next.amount = moneyStr(f.totalAmount);
    if (f.gstAmount !== null) next.gstAmount = moneyStr(f.gstAmount);
    if (f.description) next.description = f.description.slice(0, 500);
    const n: string[] = [];
    if (f.referenceNumber) {
      const match = findByRef(pis, (p) => p.piNumber, f.referenceNumber);
      if (match && match !== piId) {
        setPiId(match);
        n.push(`Linked PI was selected from the reference "${f.referenceNumber}" on the PO.`);
      } else if (!match) n.push(`The PO quotes "${f.referenceNumber}", which does not match an open PI - select the PI yourself.`);
    }
    if (f.totalAmount === null) n.push("No total amount could be read - enter the PO amount.");
    if (f.totalAmount !== null && pi && f.totalAmount > Number(pi.amount)) n.push(`PO total is higher than the PI amount (${fmtMoney(pi.amount)}).`);
    setNotes(n);
    setPrefill(next);
    setVersion((v) => v + 1);
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const o = formToObject(e.currentTarget);
    try {
      const res = await api<{ po: { id: string; projectId: string }; warnings: string[] }>("POST", "/api/pos", {
        piId: o.piId,
        poNumber: o.poNumber,
        poDate: o.poDate,
        vendorName: o.vendorName,
        amount: o.amount,
        gstAmount: o.gstAmount || null,
        description: o.description || null,
        startDate: o.startDate || null,
      });
      const uploadWarning = await attachDocument(file, { docType: "PO", projectId: res.po.projectId, poId: res.po.id });
      const all = [...res.warnings, ...(uploadWarning ? [uploadWarning] : [])];
      if (all.length) {
        setWarnings(all);
        setTimeout(() => router.push(`/pos/${res.po.id}`), 3000);
      } else router.push(`/pos/${res.po.id}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card card-pad space-y-5">
      {error && <Notice kind="error">{error}</Notice>}
      {warnings.length > 0 && <Notice kind="warning">Saved with warnings: {warnings.join(" ")}</Notice>}
      <DocumentReader kind="PO" file={file} onFile={setFile} onRead={onRead} notes={notes} />
      <div className="text-sm font-semibold text-slate-800">Step 2 · Check the details</div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Field label="Linked PI *" className="md:col-span-2">
          <select name="piId" required className="input" value={piId} onChange={(e) => setPiId(e.target.value)}>
            <option value="">Select PI…</option>
            {pis.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="PI amount">
          <input className="input" disabled readOnly value={pi ? fmtMoney(pi.amount) : ""} />
        </Field>
        <Field label="PO number *">
          <input key={`n${version}`} name="poNumber" required className={cls("poNumber")} defaultValue={prefill.poNumber} />
        </Field>
        <Field label="PO date *">
          <input key={`d${version}`} name="poDate" type="date" required className={cls("poDate")} defaultValue={prefill.poDate ?? toDateInput(new Date())} />
        </Field>
        <Field label="Vendor name *">
          <input key={`v${version}`} name="vendorName" required className={cls("vendorName")} defaultValue={prefill.vendorName} />
        </Field>
        <Field label="PO amount (₹) *" hint="Total PO value incl. GST">
          <input key={`a${version}`} name="amount" required inputMode="decimal" className={cls("amount")} defaultValue={prefill.amount} />
        </Field>
        <Field label="GST included (₹)" hint="Optional - enables GST-rate check during matching">
          <input key={`g${version}`} name="gstAmount" inputMode="decimal" className={cls("gstAmount")} defaultValue={prefill.gstAmount} />
        </Field>
        <Field label="PO start date">
          <input name="startDate" type="date" className="input" defaultValue={toDateInput(new Date())} />
        </Field>
        <Field label="Description" className="md:col-span-3">
          <input key={`x${version}`} name="description" className={cls("description")} defaultValue={prefill.description} />
        </Field>
      </div>
      <div className="flex gap-2">
        <button className="btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Create PO"}
        </button>
        <button type="button" className="btn-secondary" onClick={() => router.back()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
