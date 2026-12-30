import { describe, expect, it } from "vitest";
import { compareInvoiceToPos, vendorSimilarity, type CompareInput } from "@/lib/matching/compare";
import { normalizeVendor } from "@/lib/vendor";

const base: CompareInput = {
  recorded: { vendorName: "Sparkline Electricals Pvt Ltd", invoiceNumber: "INV001", taxableAmount: "84745.76", gstAmount: "15254.24", totalAmount: "100000.00" },
  extracted: {
    vendorName: "SPARKLINE ELECTRICALS PRIVATE LIMITED",
    invoiceNumber: "INV-001",
    poReference: "PO/PUN/26/101",
    taxableAmount: 84745.76,
    gstAmount: 15254.24,
    totalAmount: 100000,
    lineItems: [{ description: "Wiring", amount: 84745.76 }],
  },
  pos: [{ poNumber: "PO/PUN/26/101", vendorName: "Sparkline Electricals", amount: "250000", gstAmount: "38135.59", invoicedByOthers: "0" }],
};

describe("vendor normalisation", () => {
  it("ignores legal suffixes, punctuation and M/s", () => {
    expect(normalizeVendor("M/s. Sparkline Electricals Pvt. Ltd.")).toBe("sparkline electricals");
    expect(normalizeVendor("SPARKLINE ELECTRICALS PRIVATE LIMITED")).toBe("sparkline electricals");
  });
  it("scores similarity", () => {
    expect(vendorSimilarity("ABC Traders", "abc traders pvt ltd")).toBe("MATCH");
    expect(vendorSimilarity("ABC Traders Mumbai", "ABC Traders")).toBe("PARTIAL");
    expect(vendorSimilarity("ABC Traders", "XYZ Interiors")).toBe("MISMATCH");
  });
});

describe("compareInvoiceToPos", () => {
  it("returns MATCHED when every critical field agrees", () => {
    const r = compareInvoiceToPos(base);
    expect(r.status).toBe("MATCHED");
    expect(r.checks.find((c) => c.field === "poNumber")?.result).toBe("MATCH");
    expect(r.checks.find((c) => c.field === "invoiceNumber")?.result).toBe("MATCH"); // INV-001 ≈ INV001
  });

  it("flags MISMATCH when the document total differs from the entered total", () => {
    const r = compareInvoiceToPos({ ...base, extracted: { ...base.extracted!, totalAmount: 110000 } });
    expect(r.status).toBe("MISMATCH");
    expect(r.checks.find((c) => c.field === "totalAmount")?.result).toBe("MISMATCH");
  });

  it("flags MISMATCH when cumulative invoicing exceeds the PO value", () => {
    const r = compareInvoiceToPos({ ...base, pos: [{ ...base.pos[0], invoicedByOthers: "200000" }] });
    expect(r.checks.find((c) => c.field === "poValue")?.result).toBe("MISMATCH");
    expect(r.status).toBe("MISMATCH");
  });

  it("flags MISMATCH when the invoice quotes a different PO", () => {
    const r = compareInvoiceToPos({ ...base, extracted: { ...base.extracted!, poReference: "PO/XYZ/999" } });
    expect(r.status).toBe("MISMATCH");
  });

  it("never returns MATCHED without a document extraction (rule-based only)", () => {
    const r = compareInvoiceToPos({ ...base, extracted: null });
    expect(r.status).toBe("PARTIALLY_MATCHED");
    expect(r.summary).toMatch(/document not read/);
  });

  it("returns PARTIALLY_MATCHED for a near vendor name", () => {
    const r = compareInvoiceToPos({ ...base, pos: [{ ...base.pos[0], vendorName: "Sparkline Electricals and Lighting Solutions" }] });
    expect(r.status).toBe("PARTIALLY_MATCHED");
  });
});
