import { describe, expect, it } from "vitest";
import { dateStr, findByRef, findProjectByStore, invoiceAmounts, normRef } from "@/lib/prefill";

describe("document pre-fill helpers", () => {
  it("matches references regardless of separators and case", () => {
    expect(normRef("PO/MUM/2026-014")).toBe(normRef("po mum 2026 014"));
    const pos = [
      { id: "a", poNumber: "PO/MUM/2026/014" },
      { id: "b", poNumber: "PO/MUM/2026/015" },
    ];
    expect(findByRef(pos, (p) => p.poNumber, "PO-MUM-2026-014")).toBe("a");
    expect(findByRef(pos, (p) => p.poNumber, "PO-999")).toBeNull();
    expect(findByRef(pos, (p) => p.poNumber, null)).toBeNull();
  });

  it("does not guess when a reference matches more than one option", () => {
    expect(findByRef([{ id: "a", n: "PO 1" }, { id: "b", n: "PO-1" }], (o) => o.n, "PO1")).toBeNull();
  });

  it("derives a missing amount from the printed total and flags it", () => {
    const r = invoiceAmounts({ taxableAmount: null, gstAmount: 18000, totalAmount: 118000 });
    expect(r.taxable).toBe("100000.00");
    expect(r.gst).toBe("18000.00");
    expect(r.warnings[0]).toMatch(/worked out/);
  });

  it("warns when taxable + GST does not equal the printed total", () => {
    const r = invoiceAmounts({ taxableAmount: 100000, gstAmount: 18000, totalAmount: 120000 });
    expect(r.warnings.join(" ")).toMatch(/does not equal/);
    expect(invoiceAmounts({ taxableAmount: 100000, gstAmount: 18000, totalAmount: 118000 }).warnings).toHaveLength(0);
  });

  it("accepts only real ISO dates", () => {
    expect(dateStr("2026-09-01")).toBe("2026-09-01");
    expect(dateStr("01/09/2026")).toBe("");
    expect(dateStr(null)).toBe("");
  });

  it("picks a project from the printed store only when exactly one matches", () => {
    const projects = [
      { id: "p1", store: { name: "Pune Store", code: "PUN01" } },
      { id: "p2", store: { name: "Mumbai Store", code: "MUM03" } },
    ];
    expect(findProjectByStore(projects, "Deliver to: Pune Store, FC Road")).toBe("p1");
    expect(findProjectByStore(projects, "Head office")).toBeNull();
  });
});
