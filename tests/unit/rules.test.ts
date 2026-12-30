import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { can } from "@/lib/permissions";
import { contributesToCapex, invoiceCapexValue } from "@/services/capex";
import { planDocTransition } from "@/services/lifecycle";
import { derivePaymentStatus } from "@/services/payments";

const D = (n: number) => new Prisma.Decimal(n);

describe("CAPEX rules", () => {
  it("only APPROVED invoices contribute", () => {
    expect(contributesToCapex("APPROVED")).toBe(true);
    for (const s of ["DRAFT", "SUBMITTED", "REJECTED", "DISPUTED"]) expect(contributesToCapex(s)).toBe(false);
  });
  it("uses total or taxable value per basis", () => {
    const inv = { taxableAmount: "84745.76", totalAmount: "100000" };
    expect(invoiceCapexValue(inv, "TOTAL").toFixed(2)).toBe("100000.00");
    expect(invoiceCapexValue(inv, "TAXABLE").toFixed(2)).toBe("84745.76");
  });
});

describe("payment status derivation", () => {
  it("is independent of approval and follows amounts paid", () => {
    expect(derivePaymentStatus(D(1000), D(0))).toBe("PENDING");
    expect(derivePaymentStatus(D(1000), D(400))).toBe("PARTIALLY_PAID");
    expect(derivePaymentStatus(D(1000), D(999.5))).toBe("PAID"); // within ₹1 tolerance
    expect(derivePaymentStatus(D(1000), D(400), true)).toBe("ON_HOLD");
  });
});

describe("RBAC", () => {
  it("only Finance/Admin approve invoices and record payments", () => {
    expect(can("FINANCE", "invoice:approve")).toBe(true);
    expect(can("ADMIN", "invoice:approve")).toBe(true);
    expect(can("PROJECT_TEAM", "invoice:approve")).toBe(false);
    expect(can("MANAGEMENT", "invoice:approve")).toBe(false);
    expect(can("PROJECT_TEAM", "payment:write")).toBe(false);
  });
  it("management is read-only + reports", () => {
    expect(can("MANAGEMENT", "report:export")).toBe(true);
    expect(can("MANAGEMENT", "txn:write")).toBe(false);
    expect(can("MANAGEMENT", "project:write")).toBe(false);
  });
});

describe("PI/PO lifecycle", () => {
  const doc = { status: "DRAFT", submissionDate: null, approvalDate: null, completionDate: null };
  it("stamps submission date on submit", () => {
    const at = new Date("2026-08-04");
    const p = planDocTransition(doc, "SUBMIT", { id: "u", role: "PROJECT_TEAM" }, { date: at });
    expect(p.to).toBe("SUBMITTED");
    expect(p.data.submissionDate).toEqual(at);
  });
  it("blocks invalid transitions", () => {
    expect(() => planDocTransition(doc, "APPROVE", { id: "u", role: "FINANCE" })).toThrow(/Cannot approve/);
  });
  it("blocks Project Team from approving", () => {
    expect(() => planDocTransition({ ...doc, status: "SUBMITTED" }, "APPROVE", { id: "u", role: "PROJECT_TEAM" })).toThrow(/Finance or Admin/);
  });
  it("requires a comment to reject", () => {
    expect(() => planDocTransition({ ...doc, status: "SUBMITTED" }, "REJECT", { id: "u", role: "FINANCE" })).toThrow(/comment/);
  });
});
