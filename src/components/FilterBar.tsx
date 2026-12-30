"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { INVOICE_APPROVAL_STATUSES, PAYMENT_STATUSES, PROJECT_STATUSES, STATUS_LABELS } from "@/lib/constants";

export interface FilterOptions {
  stores: Array<{ id: string; name: string; code: string }>;
  categories: Array<{ id: string; name: string; subcategories: Array<{ id: string; name: string }> }>;
}

type Key = "search" | "storeId" | "status" | "startFrom" | "startTo" | "categoryId" | "subcategoryId" | "approvalStatus" | "paymentStatus";

/** URL-driven filter bar: every change updates the query string, server re-renders with real data. */
export function FilterBar({ options, show }: { options: FilterOptions; show: Key[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const get = (k: string) => sp.get(k) ?? "";

  function set(k: Key, v: string) {
    const next = new URLSearchParams(sp.toString());
    if (v) next.set(k, v);
    else next.delete(k);
    if (k === "categoryId") next.delete("subcategoryId");
    router.push(`${pathname}?${next.toString()}`);
  }

  const subs = useMemo(() => options.categories.find((c) => c.id === get("categoryId"))?.subcategories ?? [], [options.categories, sp]); // eslint-disable-line react-hooks/exhaustive-deps
  const has = (k: Key) => show.includes(k);
  const active = show.some((k) => get(k));

  return (
    <div className="card mb-5 grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
      {has("search") && (
        <label>
          <span className="label">Search</span>
          <input
            className="input"
            placeholder="Project / store…"
            defaultValue={get("search")}
            onKeyDown={(e) => e.key === "Enter" && set("search", (e.target as HTMLInputElement).value)}
            onBlur={(e) => e.target.value !== get("search") && set("search", e.target.value)}
          />
        </label>
      )}
      {has("storeId") && (
        <label>
          <span className="label">Store</span>
          <select className="input" value={get("storeId")} onChange={(e) => set("storeId", e.target.value)}>
            <option value="">All stores</option>
            {options.stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.code})
              </option>
            ))}
          </select>
        </label>
      )}
      {has("status") && (
        <label>
          <span className="label">Project status</span>
          <select className="input" value={get("status")} onChange={(e) => set("status", e.target.value)}>
            <option value="">All</option>
            {PROJECT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      )}
      {has("startFrom") && (
        <label>
          <span className="label">Start date from</span>
          <input type="date" className="input" value={get("startFrom")} onChange={(e) => set("startFrom", e.target.value)} />
        </label>
      )}
      {has("startTo") && (
        <label>
          <span className="label">Start date to</span>
          <input type="date" className="input" value={get("startTo")} onChange={(e) => set("startTo", e.target.value)} />
        </label>
      )}
      {has("categoryId") && (
        <label>
          <span className="label">Category</span>
          <select className="input" value={get("categoryId")} onChange={(e) => set("categoryId", e.target.value)}>
            <option value="">All</option>
            {options.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {has("subcategoryId") && (
        <label>
          <span className="label">Subcategory</span>
          <select className="input" value={get("subcategoryId")} onChange={(e) => set("subcategoryId", e.target.value)} disabled={!get("categoryId")}>
            <option value="">{get("categoryId") ? "All" : "Select a category first"}</option>
            {subs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {has("approvalStatus") && (
        <label>
          <span className="label">Invoice approval</span>
          <select className="input" value={get("approvalStatus")} onChange={(e) => set("approvalStatus", e.target.value)}>
            <option value="">All</option>
            {INVOICE_APPROVAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      )}
      {has("paymentStatus") && (
        <label>
          <span className="label">Payment status</span>
          <select className="input" value={get("paymentStatus")} onChange={(e) => set("paymentStatus", e.target.value)}>
            <option value="">All</option>
            {PAYMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      )}
      {active && (
        <div className="flex items-end">
          <button className="btn-secondary w-full" onClick={() => router.push(pathname)}>
            Clear filters
          </button>
        </div>
      )}
    </div>
  );
}
