import { describe, expect, it } from "vitest";
import { cleanOcrText, parseAmount, parseDate, parseDocumentText } from "@/lib/ai/parse-text";

// Shaped like DeepSeek-OCR 2 "<|grounding|>Convert the document to markdown." output.
const INVOICE = `<|ref|>title<|/ref|><|det|>[[20, 10, 300, 40]]<|/det|>
# TAX INVOICE

<|ref|>text<|/ref|><|det|>[[20, 50, 400, 90]]<|/det|>
**Sparkline Electricals Pvt. Ltd.**
Plot 14, MIDC Bhosari, Pune 411026
GSTIN: 27AABCS1234F1Z5

Invoice No.: SE/2026/0091 | Invoice Date: 12/11/2026
PO No: PO/PUN/26/101 | PO Date: 01-Nov-2026

Bill To: Frido Retail Pvt Ltd, GSTIN 27AAACF9999K1Z2
Ship To: Pune Store, FC Road

<table><tr><td>Sr</td><td>Description</td><td>HSN</td><td>Qty</td><td>Rate</td><td>Amount</td></tr>
<tr><td>1</td><td>LED panel 2x2</td><td>9405</td><td>100</td><td>1,000.00</td><td>1,00,000.00</td></tr></table>

<table><tr><td>Taxable Value</td><td>1,00,000.00</td></tr>
<tr><td>CGST @ 9%</td><td>9,000.00</td></tr>
<tr><td>SGST @ 9%</td><td>9,000.00</td></tr>
<tr><td>Grand Total</td><td>₹ 1,18,000.00</td></tr></table>
Amount in words: Rupees One Lakh Eighteen Thousand Only`;

const PO = `# PURCHASE ORDER
Frido Retail Pvt Ltd
GSTIN: 27AAACF9999K1Z2
PO Number: PO/MUM/26/301
Order Date: 25 September 2026
Indent No: PI/MUM/26/014
To:
CoolAir Systems LLP
GSTIN 27AAFFC5555L1Z9
Deliver to: Mumbai Andheri Store
| Item | Qty | Amount |
|---|---|---|
| Split AC 2 Ton | 10 | 2,96,610.17 |
Sub Total 2,96,610.17
IGST 18% 53,389.83
Total Amount 3,50,000.00`;

describe("OCR text cleanup", () => {
  it("strips grounding tags, markdown and HTML table markup", () => {
    const lines = cleanOcrText(INVOICE);
    expect(lines[0]).toBe("TAX INVOICE");
    expect(lines).toContain("Sparkline Electricals Pvt. Ltd.");
    expect(lines.some((l) => l.includes("<"))).toBe(false);
    expect(lines).toContain("Grand Total | ₹ 1,18,000.00");
  });
});

describe("parsers", () => {
  it("reads Indian amounts", () => {
    expect(parseAmount("1,18,000.00")).toBe(118000);
    expect(parseAmount("₹ 3,50,000")).toBe(350000);
  });
  it("reads Indian (DD/MM) and text dates, rejecting impossible ones", () => {
    expect(parseDate("Date: 12/11/2026")).toBe("2026-11-12");
    expect(parseDate("01-Nov-2026")).toBe("2026-11-01");
    expect(parseDate("25 September 2026")).toBe("2026-09-25");
    expect(parseDate("2026-09-25")).toBe("2026-09-25");
    expect(parseDate("31/02/2026")).toBeNull();
    expect(parseDate("SE/2026/0091")).toBeNull();
  });
});

describe("tax invoice", () => {
  const f = parseDocumentText(INVOICE, "INVOICE");
  it("finds number, date, PO reference", () => {
    expect(f.documentNumber).toBe("SE/2026/0091");
    expect(f.documentDate).toBe("2026-11-12");
    expect(f.referenceNumber).toBe("PO/PUN/26/101");
  });
  it("takes the supplier (not the buyer) as vendor", () => {
    expect(f.vendorName).toBe("Sparkline Electricals Pvt. Ltd.");
    expect(f.vendorGstin).toBe("27AABCS1234F1Z5");
  });
  it("reads taxable, GST (CGST+SGST) and grand total", () => {
    expect(f.taxableAmount).toBe(100000);
    expect(f.gstAmount).toBe(18000);
    expect(f.totalAmount).toBe(118000);
  });
  it("reads the delivery location", () => {
    expect(f.storeName).toBe("Pune Store, FC Road");
  });
});

describe("purchase order", () => {
  const f = parseDocumentText(PO, "PO");
  it("finds PO number, date and PI reference", () => {
    expect(f.documentNumber).toBe("PO/MUM/26/301");
    expect(f.documentDate).toBe("2026-09-25");
    expect(f.referenceNumber).toBe("PI/MUM/26/014");
  });
  it("takes the 'To' party as vendor with its GSTIN", () => {
    expect(f.vendorName).toBe("CoolAir Systems LLP");
    expect(f.vendorGstin).toBe("27AAFFC5555L1Z9");
  });
  it("reads amounts", () => {
    expect(f.taxableAmount).toBe(296610.17);
    expect(f.gstAmount).toBe(53389.83);
    expect(f.totalAmount).toBe(350000);
  });
});

describe("missing data", () => {
  it("returns nulls instead of guessing", () => {
    const f = parseDocumentText("Some unrelated letter\nThank you", "INVOICE");
    expect(f).toMatchObject({ documentNumber: null, documentDate: null, totalAmount: null, taxableAmount: null, gstAmount: null });
  });
});

describe("amounts in words", () => {
  it("converts Indian number words", async () => {
    const { wordsToAmount } = await import("@/lib/ai/parse-text");
    expect(wordsToAmount("INR Two Lakh Twenty Eight Thousand Two Hundred Seventy One Only")).toBe(228271);
    expect(wordsToAmount("Rupees One Crore Five Lakh and Paise Fifty Only")).toBe(10500000.5);
    expect(wordsToAmount("Rs. Nine Hundred Ninety-Nine Only")).toBe(999);
    expect(wordsToAmount("Amount Chargeable (in words)")).toBeNull();
  });

  it("uses the total in words when the printed figure is unreadable", () => {
    const text = [
      "Taxable Value | 1,00,000.00",
      "IGST 18% | 18,000.00",
      "Toa | 4Nesj | %1l8,OOO", // garbled total
      "Amount Chargeable (in words)",
      "INR One Lakh Eighteen Thousand Only",
    ].join("\n");
    expect(parseDocumentText(text, "INVOICE")).toMatchObject({ totalAmount: 118000, taxableAmount: 100000, gstAmount: 18000 });
  });
});
