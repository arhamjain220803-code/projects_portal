"use client";

import { useEffect, useState } from "react";
import { Notice } from "@/components/Actions";
import { api } from "@/lib/client-api";
import { fmtMoney } from "@/lib/format";
import { FIELD_LABELS, type FieldSource, type ReadFields, type SourceField } from "@/lib/prefill";

const AMOUNT_FIELDS: SourceField[] = ["taxableAmount", "gstAmount", "totalAmount"];

/** Value / page / line / confidence for each field, so the user can confirm it at a glance. */
function SourceTable({ fields }: { fields: ReadFields }) {
  const rows = (Object.keys(FIELD_LABELS) as SourceField[])
    .map((k) => ({ k, s: fields.sources?.[k], v: fields[k] }))
    .filter((r): r is { k: SourceField; s: FieldSource; v: string | number } => !!r.s && r.v !== null);
  if (rows.length === 0) return null;
  const flagged = rows.some((r) => r.s.low || r.s.corrected);
  return (
    <details className="text-xs" open={flagged || undefined}>
      <summary className="cursor-pointer text-slate-600">Where each value was read from ({rows.length})</summary>
      <table className="mt-1 w-full">
        <thead>
          <tr className="text-left text-slate-500">
            <th className="py-1 pr-2 font-medium">Field</th>
            <th className="py-1 pr-2 font-medium">Value</th>
            <th className="py-1 pr-2 font-medium">Page</th>
            <th className="py-1 pr-2 font-medium">Line in the document</th>
            <th className="py-1 text-right font-medium">Confidence</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ k, s, v }) => (
            <tr key={k} className={`border-t border-slate-100 ${s.low || s.corrected ? "bg-red-50" : ""}`}>
              <td className="py-1 pr-2 text-slate-600">{FIELD_LABELS[k]}</td>
              <td className="py-1 pr-2 font-medium text-slate-800">{AMOUNT_FIELDS.includes(k) ? fmtMoney(Number(v)) : String(v)}</td>
              <td className="py-1 pr-2">{s.page}</td>
              <td className="py-1 pr-2 font-mono text-[11px] text-slate-600">{s.line}</td>
              <td className={`py-1 text-right ${s.low || s.corrected ? "font-semibold text-red-700" : "text-slate-600"}`}>
                {s.ocr ? `${s.conf}% OCR` : "Exact text"}
                {s.corrected ? " · corrected" : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

const LABEL = { PI: "PI document", PO: "PO document", INVOICE: "Tax invoice" } as const;

/**
 * Step 1 of the PI / PO / invoice create forms: choose the document, the server reads it,
 * and `onRead` pre-fills the form. The chosen file is kept by the parent and attached to
 * the record when the form is saved.
 */
export function DocumentReader({
  kind,
  file,
  onFile,
  onRead,
  notes,
}: {
  kind: "PI" | "PO" | "INVOICE";
  file: File | null;
  onFile: (f: File | null) => void;
  onRead: (fields: ReadFields) => void;
  notes: string[];
}) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<ReadFields | null>(null);
  const [model, setModel] = useState<string | null>(null);

  useEffect(() => {
    api<{ enabled: boolean }>("GET", "/api/extract")
      .then((r) => setEnabled(r.enabled))
      .catch(() => setEnabled(false));
  }, []);

  async function read(f: File) {
    setBusy(true);
    setError(null);
    setFields(null);
    const fd = new FormData();
    fd.set("file", f);
    fd.set("kind", kind);
    try {
      const res = await api<{ fields: ReadFields; model: string }>("POST", "/api/extract", fd);
      setFields(res.fields);
      setModel(res.model);
      onRead(res.fields);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read the document");
    } finally {
      setBusy(false);
    }
  }

  const readable = file && /\.(pdf|png|jpe?g|webp)$/i.test(file.name);

  return (
    <div className="rounded-lg border border-brand-100 bg-brand-50/60 p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-slate-800">Step 1 · Upload the {LABEL[kind].toLowerCase()}</div>
          <div className="text-xs text-slate-500">
            {enabled === false
              ? "Automatic reading is switched off on this server, so enter the values by hand. The file will still be attached."
              : "The values are read from the document and filled in below. Check them before saving."}
          </div>
        </div>
        {file && enabled && readable && (
          <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => read(file)}>
            Read again
          </button>
        )}
      </div>
      <input
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.webp"
        className="input bg-white"
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          onFile(f);
          setFields(null);
          setError(null);
          if (f && enabled) void read(f);
        }}
      />
      {busy && <p className="mt-2 text-sm text-brand-700">Reading document… this can take up to a minute.</p>}
      {error && (
        <div className="mt-2">
          <Notice kind="error">{error} You can still type the values below.</Notice>
        </div>
      )}
      {fields && !busy && (
        <div className="mt-3 space-y-2">
          <Notice kind="success">
            Values read from {file?.name}. Fields filled from the document are highlighted - please verify them.
            {model && <span className="block text-xs opacity-75">Read with: {model}</span>}
          </Notice>
          {(fields.warnings?.length || notes.length > 0) && (
            <Notice kind="warning">
              <ul className="list-disc pl-4">
                {[...(fields.warnings ?? []), ...notes].map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </Notice>
          )}
          <SourceTable fields={fields} />
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-600 md:grid-cols-4">
            {fields.vendorGstin && <span>Vendor GSTIN: {fields.vendorGstin}</span>}
            {fields.referenceNumber && <span>Reference quoted: {fields.referenceNumber}</span>}
            {fields.storeName && <span>Store / site: {fields.storeName}</span>}
            {fields.totalAmount !== null && <span>Printed total: {fmtMoney(fields.totalAmount)}</span>}
          </div>
          {fields.lineItems.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-slate-600">{fields.lineItems.length} line item(s) read</summary>
              <table className="mt-1 w-full">
                <thead>
                  <tr className="text-left text-slate-500">
                    <th className="py-1 pr-2 font-medium">Description</th>
                    <th className="py-1 pr-2 text-right font-medium">Qty</th>
                    <th className="py-1 pr-2 text-right font-medium">Rate</th>
                    <th className="py-1 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {fields.lineItems.map((l, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="py-1 pr-2">{l.description}</td>
                      <td className="py-1 pr-2 text-right">{l.quantity ?? ""}</td>
                      <td className="py-1 pr-2 text-right">{l.unitPrice !== null ? fmtMoney(l.unitPrice) : ""}</td>
                      <td className="py-1 text-right">{l.amount !== null ? fmtMoney(l.amount) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

/** Upload the chosen file and attach it to the newly created record. Returns a warning on failure. */
export async function attachDocument(
  file: File | null,
  target: { docType: "PI" | "PO" | "INVOICE"; projectId: string; piId?: string; poId?: string; invoiceId?: string },
): Promise<string | null> {
  if (!file) return null;
  const fd = new FormData();
  fd.set("file", file);
  for (const [k, v] of Object.entries(target)) if (v) fd.set(k, v);
  try {
    await api("POST", "/api/documents", fd);
    return null;
  } catch (err) {
    return `Saved, but the document upload failed: ${err instanceof Error ? err.message : ""}`;
  }
}
