"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client-api";
import { fmtDateTime, toDateInput } from "@/lib/format";
import { Notice } from "./Actions";

interface Target {
  projectId: string;
  piId?: string;
  poId?: string;
  invoiceId?: string;
}
interface OutlookMessage {
  id: string;
  subject: string;
  sender: string;
  recipients: string;
  receivedAt: string;
  hasAttachments: boolean;
  preview: string;
}

/** Link an email to a record - by searching Outlook (if configured) or by manual entry. */
export function EmailLinker({ target, outlookEnabled, defaultQuery = "" }: { target: Target; outlookEnabled: boolean; defaultQuery?: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"closed" | "outlook" | "manual">("closed");
  const [q, setQ] = useState(defaultQuery);
  const [results, setResults] = useState<OutlookMessage[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ messages: OutlookMessage[] }>("GET", `/api/outlook/search?q=${encodeURIComponent(q)}`);
      setResults(r.messages);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search failed");
    } finally {
      setBusy(false);
    }
  }

  async function link(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await api("POST", "/api/emails", { ...target, ...body });
      setMode("closed");
      setResults(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Linking failed");
    } finally {
      setBusy(false);
    }
  }

  if (mode === "closed")
    return (
      <div className="flex flex-wrap gap-2">
        {outlookEnabled && (
          <button className="btn-secondary btn-sm" onClick={() => setMode("outlook")}>
            ✉ Find in Outlook
          </button>
        )}
        <button className="btn-secondary btn-sm" onClick={() => setMode("manual")}>
          + Add email reference
        </button>
      </div>
    );

  return (
    <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3">
      {error && <Notice kind="error">{error}</Notice>}
      {mode === "outlook" ? (
        <>
          <div className="flex gap-2">
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="PI / PO / invoice number or vendor" onKeyDown={(e) => e.key === "Enter" && search()} />
            <button className="btn-primary" onClick={search} disabled={busy}>
              Search
            </button>
          </div>
          {results && results.length === 0 && <div className="text-sm text-slate-500">No matching emails.</div>}
          {results && results.length > 0 && (
            <ul className="max-h-80 divide-y divide-slate-200 overflow-auto rounded border border-slate-200 bg-white">
              {results.map((m) => (
                <li key={m.id} className="flex items-start justify-between gap-3 p-2 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{m.subject}</div>
                    <div className="truncate text-xs text-slate-500">
                      {m.sender} · {fmtDateTime(m.receivedAt)} {m.hasAttachments && "· 📎"}
                    </div>
                    <div className="truncate text-xs text-slate-400">{m.preview}</div>
                  </div>
                  <button className="btn-primary btn-sm shrink-0" disabled={busy} onClick={() => link({ source: "OUTLOOK", externalMessageId: m.id })}>
                    Link
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const att = String(fd.get("attachments") || "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
              .map((name) => ({ name }));
            void link({ source: "MANUAL", subject: fd.get("subject"), sender: fd.get("sender"), recipients: fd.get("recipients"), emailDate: fd.get("emailDate"), webLink: fd.get("webLink") || null, attachments: att });
          }}
        >
          <label className="sm:col-span-2">
            <span className="label">Subject *</span>
            <input name="subject" required className="input" />
          </label>
          <label>
            <span className="label">Sender *</span>
            <input name="sender" required className="input" />
          </label>
          <label>
            <span className="label">Recipients *</span>
            <input name="recipients" required className="input" />
          </label>
          <label>
            <span className="label">Email date *</span>
            <input name="emailDate" type="date" required className="input" defaultValue={toDateInput(new Date())} />
          </label>
          <label>
            <span className="label">Outlook link (optional)</span>
            <input name="webLink" type="url" className="input" placeholder="https://outlook.office.com/…" />
          </label>
          <label className="sm:col-span-2">
            <span className="label">Attachment names (comma separated)</span>
            <input name="attachments" className="input" />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button className="btn-primary" disabled={busy}>
              Save reference
            </button>
          </div>
        </form>
      )}
      <button className="text-xs text-slate-500 underline" onClick={() => setMode("closed")}>
        Close
      </button>
    </div>
  );
}
