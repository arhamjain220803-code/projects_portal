"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ROLE_LABELS, type Role } from "@/lib/constants";
import { can, type Permission } from "@/lib/permissions";

const NAV: Array<{ href: string; label: string; icon: string; perm?: Permission }> = [
  { href: "/dashboard", label: "Dashboard", icon: "▦" },
  { href: "/projects", label: "Projects", icon: "◫" },
  { href: "/pis", label: "Purchase Indents", icon: "▤" },
  { href: "/pos", label: "Purchase Orders", icon: "▥" },
  { href: "/invoices", label: "Tax Invoices", icon: "▧" },
  { href: "/approvals", label: "Approvals", icon: "✓" },
  { href: "/payments", label: "Payments", icon: "₹" },
  { href: "/emails", label: "Outlook & Emails", icon: "✉" },
  { href: "/reports", label: "Reports & Export", icon: "⇩", perm: "report:export" },
  { href: "/audit", label: "Audit Log", icon: "☰", perm: "audit:view" },
  { href: "/admin", label: "Admin & Masters", icon: "⚙", perm: "category:write" },
];

export function Shell({ user, children }: { user: { name: string; role: Role }; children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const nav = (
    <nav className="flex flex-1 flex-col gap-0.5 px-3 py-4">
      {NAV.filter((n) => !n.perm || can(user.role, n.perm)).map((n) => {
        const active = pathname === n.href || pathname.startsWith(n.href + "/");
        return (
          <Link
            key={n.href}
            href={n.href}
            onClick={() => setOpen(false)}
            className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium ${active ? "bg-white/10 text-white" : "text-slate-300 hover:bg-white/5 hover:text-white"}`}
          >
            <span className="w-4 text-center text-base opacity-80">{n.icon}</span>
            {n.label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-brand-900 transition-transform lg:static lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex h-14 items-center gap-2 border-b border-white/10 px-5">
          <div className="flex h-7 w-7 items-center justify-center rounded bg-brand-500 text-xs font-bold text-white">CX</div>
          <div className="text-sm font-semibold text-white">CAPEX Portal</div>
        </div>
        {nav}
        <div className="border-t border-white/10 p-4 text-xs text-slate-300">
          <div className="font-medium text-white">{user.name}</div>
          <div>{ROLE_LABELS[user.role]}</div>
          <div className="mt-2 flex gap-3">
            <Link href="/account/password" className="text-slate-300 underline hover:text-white">
              Change password
            </Link>
            <button onClick={logout} className="text-slate-300 underline hover:text-white">
              Sign out
            </button>
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setOpen(false)} />}

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:hidden">
          <button className="btn-secondary btn-sm" onClick={() => setOpen(true)} aria-label="Open menu">
            ☰
          </button>
          <span className="text-sm font-semibold">CAPEX Portal</span>
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
