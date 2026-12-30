"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client-api";

export function PasswordForm({ name, forced }: { name: string; forced: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const newPassword = String(fd.get("newPassword"));
    if (newPassword !== String(fd.get("confirm"))) {
      setError("The two new passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("POST", "/api/account/password", { currentPassword: fd.get("currentPassword"), newPassword });
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the password");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card w-full max-w-sm space-y-4 p-6">
      <div>
        <div className="mb-3 flex h-9 w-9 items-center justify-center rounded bg-brand-600 text-sm font-bold text-white">CX</div>
        <h1>{forced ? "Set your own password" : "Change password"}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {forced ? `Welcome, ${name}. You signed in with a temporary password - please choose your own to continue.` : `Signed in as ${name}.`}
        </p>
      </div>
      {error && <div className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      <label className="block">
        <span className="label">{forced ? "Temporary password" : "Current password"}</span>
        <input name="currentPassword" type="password" required autoComplete="current-password" className="input" />
      </label>
      <label className="block">
        <span className="label">New password</span>
        <input name="newPassword" type="password" required minLength={10} autoComplete="new-password" className="input" />
        <span className="mt-1 block text-xs text-slate-500">At least 10 characters, with a letter and a number.</span>
      </label>
      <label className="block">
        <span className="label">Confirm new password</span>
        <input name="confirm" type="password" required minLength={10} autoComplete="new-password" className="input" />
      </label>
      <button type="submit" disabled={busy} className="btn-primary w-full">
        {busy ? "Saving…" : "Save new password"}
      </button>
      {!forced && (
        <Link href="/dashboard" className="block text-center text-sm text-slate-500 underline">
          Cancel
        </Link>
      )}
    </form>
  );
}
