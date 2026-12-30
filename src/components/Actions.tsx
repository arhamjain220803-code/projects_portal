"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { api } from "@/lib/client-api";
import { toDateInput } from "@/lib/format";

export function Notice({ kind, children, onClose }: { kind: "error" | "warning" | "success"; children: ReactNode; onClose?: () => void }) {
  const cls = { error: "bg-red-50 text-red-700 border-red-200", warning: "bg-amber-50 text-amber-800 border-amber-200", success: "bg-emerald-50 text-emerald-700 border-emerald-200" }[kind];
  return (
    <div className={`mb-3 flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm ${cls}`}>
      <div>{children}</div>
      {onClose && (
        <button onClick={onClose} className="text-xs opacity-70 hover:opacity-100">
          ✕
        </button>
      )}
    </div>
  );
}

export interface WorkflowAction {
  action: string;
  label: string;
  style?: "primary" | "secondary" | "danger" | "success";
  /** "required" forces a comment; "optional" shows the box. */
  comment?: "required" | "optional";
  /** Let the user pick the business date of the action. */
  withDate?: boolean;
  confirm?: string;
}

/** Workflow buttons (submit / approve / reject …) with an inline comment + date panel. */
export function WorkflowActions({ url, actions }: { url: string; actions: WorkflowAction[] }) {
  const router = useRouter();
  const [pending, setPending] = useState<WorkflowAction | null>(null);
  const [comment, setComment] = useState("");
  const [date, setDate] = useState(toDateInput(new Date()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (actions.length === 0) return null;

  async function run(a: WorkflowAction) {
    setBusy(true);
    setError(null);
    try {
      await api("POST", url, { action: a.action, comment: comment || null, date: a.withDate ? date : null });
      setPending(null);
      setComment("");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  const btn = (s?: string) => (s === "danger" ? "btn-danger" : s === "success" ? "btn-success" : s === "secondary" ? "btn-secondary" : "btn-primary");

  return (
    <div>
      {error && <Notice kind="error" onClose={() => setError(null)}>{error}</Notice>}
      {!pending ? (
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => (
            <button
              key={a.action}
              className={btn(a.style)}
              disabled={busy}
              onClick={() => {
                if (!a.comment && !a.withDate) {
                  if (!a.confirm || window.confirm(a.confirm)) void run(a);
                } else setPending(a);
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3">
          <div className="text-sm font-medium">{pending.label}</div>
          {pending.withDate && (
            <label className="block max-w-xs">
              <span className="label">Action date</span>
              <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
          )}
          {pending.comment && (
            <label className="block">
              <span className="label">Comment {pending.comment === "required" ? "(required)" : "(optional)"}</span>
              <textarea className="input" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
          )}
          <div className="flex gap-2">
            <button className={btn(pending.style)} disabled={busy || (pending.comment === "required" && !comment.trim())} onClick={() => run(pending)}>
              {busy ? "Saving…" : `Confirm ${pending.label.toLowerCase()}`}
            </button>
            <button className="btn-secondary" onClick={() => setPending(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Edit the four lifecycle dates of a PI / PO / invoice (PRD §9). */
export function DatesEditor({ url, dates, disabled }: { url: string; dates: Record<"startDate" | "submissionDate" | "approvalDate" | "completionDate", string | null>; disabled?: boolean }) {
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labels = { startDate: "Start date", submissionDate: "Submission date", approvalDate: "Approval date", completionDate: "Completion date" } as const;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const body: Record<string, string | null> = {};
    for (const k of Object.keys(labels)) body[k] = (fd.get(k) as string) || null;
    try {
      await api("PATCH", url, body);
      setEdit(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save}>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(Object.keys(labels) as Array<keyof typeof labels>).map((k) => (
          <label key={k} className="block">
            <span className="label">{labels[k]}</span>
            {edit ? (
              <input type="date" name={k} defaultValue={toDateInput(dates[k])} className="input" />
            ) : (
              <div className="text-sm">{dates[k] ? new Date(dates[k]!).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}</div>
            )}
          </label>
        ))}
      </div>
      {!disabled && (
        <div className="mt-3 flex gap-2">
          {edit ? (
            <>
              <button className="btn-primary btn-sm" disabled={busy}>
                Save dates
              </button>
              <button type="button" className="btn-secondary btn-sm" onClick={() => setEdit(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="btn-secondary btn-sm" onClick={() => setEdit(true)}>
              Edit dates
            </button>
          )}
        </div>
      )}
    </form>
  );
}

/** Upload a supporting document to a project / PI / PO / invoice. */
export function DocumentUpload({ target }: { target: { docType: string; projectId: string; piId?: string; poId?: string; invoiceId?: string } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "warning" | "success"; text: string } | null>(null);

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setMsg(null);
    const fd = new FormData();
    fd.set("file", file);
    for (const [k, v] of Object.entries(target)) if (v) fd.set(k, v);
    try {
      const res = await api<{ warnings: string[] }>("POST", "/api/documents", fd);
      setMsg(res.warnings.length ? { kind: "warning", text: res.warnings.join(" ") } : { kind: "success", text: `Uploaded ${file.name}` });
      router.refresh();
    } catch (err) {
      setMsg({ kind: "error", text: err instanceof Error ? err.message : "Upload failed" });
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  return (
    <div>
      {msg && <Notice kind={msg.kind} onClose={() => setMsg(null)}>{msg.text}</Notice>}
      <label className={`btn-secondary btn-sm cursor-pointer ${busy ? "opacity-50" : ""}`}>
        {busy ? "Uploading…" : "⇧ Upload document"}
        <input type="file" className="hidden" onChange={onChange} disabled={busy} accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.docx,.doc,.eml,.msg,.csv" />
      </label>
    </div>
  );
}

/** Small inline button that calls an endpoint then refreshes. */
export function InlineAction({ method, url, body, label, confirm, prompt, className = "btn-secondary btn-sm" }: { method: string; url: string; body?: unknown; label: string; confirm?: string; prompt?: string; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      disabled={busy}
      onClick={async () => {
        let finalUrl = url;
        if (prompt) {
          const reason = window.prompt(prompt);
          if (!reason) return;
          finalUrl += (url.includes("?") ? "&" : "?") + "reason=" + encodeURIComponent(reason);
        } else if (confirm && !window.confirm(confirm)) return;
        setBusy(true);
        try {
          await api(method, finalUrl, body);
          router.refresh();
        } catch (e) {
          window.alert(e instanceof Error ? e.message : "Action failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      {label}
    </button>
  );
}

/** Admin-only permanent delete: asks for a reason, then calls DELETE /api/records/:type/:id. */
export function DeleteButton({ type, id, what, redirect, small }: { type: string; id: string; what: string; redirect?: string; small?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={small ? "btn-danger btn-sm" : "btn-danger"}
      disabled={busy}
      onClick={async () => {
        const reason = window.prompt(`Permanently delete ${what}?\n\nThis cannot be undone (a copy is kept in the audit log). Type the reason to confirm:`);
        if (!reason || !reason.trim()) return;
        setBusy(true);
        try {
          await api("DELETE", `/api/records/${type}/${id}?reason=${encodeURIComponent(reason.trim())}`);
          if (redirect) router.push(redirect);
          router.refresh();
        } catch (e) {
          window.alert(e instanceof Error ? e.message : "Delete failed");
          setBusy(false);
        }
      }}
    >
      {busy ? "Deleting…" : "Delete"}
    </button>
  );
}
