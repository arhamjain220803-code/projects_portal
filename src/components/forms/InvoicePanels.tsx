"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Notice } from "@/components/Actions";
import { Field } from "@/components/ui";
import { api } from "@/lib/client-api";
import { MATCH_STATUSES, PAYMENT_MODES, STATUS_LABELS } from "@/lib/constants";
import { toDateInput } from "@/lib/format";

/** Run (AI or rule-based) matching. */
export function RunMatchButton({ invoiceId, aiEnabled, hasDocument }: { invoiceId: string; aiEnabled: boolean; hasDocument: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "warning" | "success"; text: string } | null>(null);
  return (
    <div>
      {msg && <Notice kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Notice>}
      <button
        className="btn-primary btn-sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMsg(null);
          try {
            const r = await api<{ status: string; extractionError: string | null; summary: string }>("POST", `/api/invoices/${invoiceId}/match`, {});
            setMsg(r.extractionError ? { kind: "warning", text: `${r.extractionError}. Rule-based comparison ran instead: ${STATUS_LABELS[r.status]}.` } : { kind: "success", text: `Result: ${STATUS_LABELS[r.status]} - ${r.summary}` });
            router.refresh();
          } catch (e) {
            setMsg({ kind: "error", text: e instanceof Error ? e.message : "Matching failed" });
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? (aiEnabled && hasDocument ? "AI reading invoice…" : "Comparing…") : aiEnabled ? "✦ Run AI match" : "Run match check"}
      </button>
    </div>
  );
}

/** Authorised user confirms or overrides the match result. */
export function VerifyMatchForm({ invoiceId, current }: { invoiceId: string; current: string }) {
  const router = useRouter();
  const [status, setStatus] = useState(current === "PENDING_VERIFICATION" ? "MATCHED" : current);
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api("POST", `/api/invoices/${invoiceId}/match/verify`, { status, comment: comment || null });
          setComment("");
          router.refresh();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Verified result">
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            {MATCH_STATUSES.filter((s) => s !== "PENDING_VERIFICATION").map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={status !== current ? "Comment (required - overriding system result)" : "Comment"} className="sm:col-span-2">
          <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
      </div>
      <button className="btn-secondary btn-sm" disabled={busy}>
        Record verification
      </button>
    </form>
  );
}

/** Records a payment. Used for invoice payments (/api/invoices/:id/payments) and PO advances (/api/pos/:id/advances). */
export function PaymentForm({ url, defaultAmount, submitLabel = "Record payment" }: { url: string; defaultAmount?: string; submitLabel?: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const fd = new FormData(e.currentTarget);
        try {
          await api("POST", url, {
            amount: fd.get("amount"),
            paymentDate: fd.get("paymentDate"),
            referenceNumber: fd.get("referenceNumber"),
            mode: fd.get("mode"),
            remarks: fd.get("remarks") || null,
          });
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
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Amount (₹) *">
          <input name="amount" required inputMode="decimal" className="input" defaultValue={defaultAmount} />
        </Field>
        <Field label="Payment date *">
          <input name="paymentDate" type="date" required className="input" defaultValue={toDateInput(new Date())} />
        </Field>
        <Field label="Reference number *">
          <input name="referenceNumber" required className="input" placeholder="UTR / cheque no." />
        </Field>
        <Field label="Mode *">
          <select name="mode" className="input">
            {PAYMENT_MODES.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </Field>
        <Field label="Remarks" className="sm:col-span-2">
          <input name="remarks" className="input" />
        </Field>
      </div>
      <button className="btn-primary btn-sm" disabled={busy}>
        {submitLabel}
      </button>
    </form>
  );
}

export function LinkPoForm({ invoiceId, options }: { invoiceId: string; options: Array<{ id: string; label: string }> }) {
  const router = useRouter();
  const [poId, setPoId] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (options.length === 0) return null;
  return (
    <div className="mt-3">
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <select className="input max-w-sm" value={poId} onChange={(e) => setPoId(e.target.value)}>
          <option value="">Link another PO…</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          className="btn-secondary"
          disabled={!poId}
          onClick={async () => {
            try {
              await api("POST", `/api/invoices/${invoiceId}/pos`, { poId });
              setPoId("");
              router.refresh();
            } catch (err) {
              setError(err instanceof Error ? err.message : "Failed");
            }
          }}
        >
          Link
        </button>
      </div>
    </div>
  );
}

/** Apply part of a PO advance to this invoice (counts as paid on the invoice). */
export function AdvanceAdjustForm({
  invoiceId,
  outstanding,
  advances,
}: {
  invoiceId: string;
  outstanding: string;
  advances: Array<{ id: string; label: string; balance: string }>;
}) {
  const router = useRouter();
  const [advanceId, setAdvanceId] = useState(advances[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (advances.length === 0) return null;
  const chosen = advances.find((a) => a.id === advanceId);
  const suggested = chosen ? Math.min(Number(chosen.balance), Number(outstanding)).toFixed(2) : "";
  return (
    <form
      className="space-y-3 rounded-md border border-sky-200 bg-sky-50/50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const fd = new FormData(e.currentTarget);
        try {
          await api("POST", `/api/invoices/${invoiceId}/advance-adjustments`, {
            advanceId,
            amount: fd.get("amount"),
            adjustmentDate: fd.get("adjustmentDate"),
            remarks: fd.get("remarks") || null,
          });
          router.refresh();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="text-sm font-medium text-sky-900">Adjust PO advance against this invoice</div>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Advance *" className="sm:col-span-2">
          <select className="input" value={advanceId} onChange={(e) => setAdvanceId(e.target.value)}>
            {advances.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Amount to adjust (₹) *">
          <input name="amount" required inputMode="decimal" className="input" defaultValue={suggested} key={advanceId} />
        </Field>
        <Field label="Adjustment date *">
          <input name="adjustmentDate" type="date" required className="input" defaultValue={toDateInput(new Date())} />
        </Field>
        <Field label="Remarks" className="sm:col-span-2">
          <input name="remarks" className="input" />
        </Field>
      </div>
      <button className="btn-secondary btn-sm" disabled={busy}>
        Adjust advance
      </button>
    </form>
  );
}
