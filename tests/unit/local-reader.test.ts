import PDFDocument from "pdfkit";
import { describe, expect, it } from "vitest";
import { fixOcrLine, fixOcrWord, itemsToLines, locateSources, readLocally, type ReadLine } from "@/lib/ai/local-reader";
import { gstinChecksumOk, parseDocumentText, repairGstin } from "@/lib/ai/parse-text";

function invoicePdf(): Promise<Buffer> {
  return new Promise((resolve) => {
    const d = new PDFDocument({ size: "A4", margin: 40 });
    const chunks: Buffer[] = [];
    d.on("data", (c: Buffer) => chunks.push(c));
    d.on("end", () => resolve(Buffer.concat(chunks)));
    d.fontSize(16).text("TAX INVOICE", { align: "center" }).moveDown();
    d.fontSize(11).text("Sparkline Electricals Pvt. Ltd.").text("GSTIN: 27AAPFU0939F1ZV");
    d.text("Invoice No: SE/2026/0091", 40, 200).text("Invoice Date: 12/11/2026", 330, 200);
    d.text("PO No: PO/PUN/26/101", 40, 220).text("Bill To: Arcatron Mobility Pvt Ltd", 330, 220);
    d.text("Taxable Value", 300, 340).text("1,00,000.00", 460, 340);
    d.text("CGST @ 9%", 300, 360).text("9,000.00", 460, 360);
    d.text("SGST @ 9%", 300, 380).text("9,000.00", 460, 380);
    d.text("Grand Total", 300, 400).text("1,18,000.00", 460, 400);
    d.end();
  });
}

describe("GSTIN checks", () => {
  it("validates the check digit", () => {
    expect(gstinChecksumOk("27AAPFU0939F1ZV")).toBe(true);
    expect(gstinChecksumOk("27AAPFU0939F1ZW")).toBe(false);
    expect(gstinChecksumOk("not-a-gstin")).toBe(false);
  });

  it("repairs OCR digit/letter mix-ups by position", () => {
    expect(repairGstin("27AABCS1234F175")).toBe("27AABCS1234F1Z5"); // Z read as 7
    expect(repairGstin("Z7AAPFU0939F1ZV")).toBe("27AAPFU0939F1ZV"); // 2 read as Z
    expect(repairGstin("27AAPFUO939F1ZV")).toBe("27AAPFU0939F1ZV"); // 0 read as O
    expect(repairGstin("27AAPFU0939F1ZVX")).toBeNull(); // wrong length
  });
});

describe("OCR character fixes", () => {
  it("fixes digit-like letters in amounts only", () => {
    expect(fixOcrWord("1,18,OOO.00")).toBe("1,18,000.00");
    expect(fixOcrWord("Rs.1,0l,500")).toBe("Rs.1,01,500");
    expect(fixOcrWord("Invoice")).toBe("Invoice");
    expect(fixOcrWord("SOS")).toBe("SOS"); // no digits: left alone
  });

  it("keeps the original text when a line is corrected", () => {
    const line: ReadLine = { page: 1, text: "Grand Total 1,18,OOO.00", conf: 80, ocr: true, words: ["Grand", "Total", "1,18,OOO.00"].map((t) => ({ text: t, conf: 80 })) };
    const fixed = fixOcrLine(line);
    expect(fixed.text).toBe("Grand Total 1,18,000.00");
    expect(fixed.original).toBe("Grand Total 1,18,OOO.00");
  });
});

describe("PDF text layer to lines", () => {
  it("groups items on the same baseline, left to right", () => {
    const item = (str: string, x: number, y: number) => ({ str, transform: [11, 0, 0, 11, x, y], width: str.length * 5, height: 11 });
    const lines = itemsToLines([item("1,18,000.00", 460, 400), item("Grand Total", 300, 401), item("TAX INVOICE", 250, 800)], 1);
    expect(lines.map((l) => l.text)).toEqual(["TAX INVOICE", "Grand Total | 1,18,000.00"]);
    expect(lines[1].conf).toBe(100);
  });
});

describe("source tracing", () => {
  it("links each value to its line, including GST summed from CGST + SGST", () => {
    const mk = (text: string, conf = 100, ocr = false): ReadLine => ({ page: 1, text, conf, ocr, words: text.split(" ").map((t) => ({ text: t, conf })) });
    const lines = [mk("Invoice No: A-17 Date: 05/12/2026"), mk("Taxable Value 50,000.00"), mk("CGST 4,500.00"), mk("SGST 4,500.00"), mk("Grand Total 59,000.00", 70, true)];
    const fields = parseDocumentText(lines.map((l) => l.text).join("\n"), "INVOICE");
    const s = locateSources(fields, lines);
    expect(s.totalAmount).toMatchObject({ line: "Grand Total 59,000.00", conf: 70, ocr: true });
    expect(s.gstAmount?.line).toBe("CGST 4,500.00  +  SGST 4,500.00");
    expect(s.documentDate?.line).toContain("05/12/2026");
  });
});

describe("readLocally (real files)", () => {
  it("reads a text PDF exactly, with no warnings", async () => {
    const { fields, model } = await readLocally("INVOICE", { data: await invoicePdf(), mimeType: "application/pdf" });
    expect(model).toBe("pdf.js text + rules");
    expect(fields).toMatchObject({
      documentNumber: "SE/2026/0091",
      documentDate: "2026-11-12",
      vendorName: "Sparkline Electricals Pvt. Ltd.",
      vendorGstin: "27AAPFU0939F1ZV",
      referenceNumber: "PO/PUN/26/101",
      taxableAmount: 100000,
      gstAmount: 18000,
      totalAmount: 118000,
    });
    expect(fields.sources?.totalAmount).toMatchObject({ page: 1, conf: 100, ocr: false, line: "Grand Total | 1,18,000.00" });
    expect(fields.warnings).toEqual([]);
  });

  it("OCRs an image and flags that OCR was used", async () => {
    const { pdf } = await import("pdf-to-img");
    const png = await (await pdf(await invoicePdf(), { scale: 2.5 })).getPage(1);
    const { fields, model } = await readLocally("INVOICE", { data: png, mimeType: "image/png" });
    expect(model).toBe("Tesseract OCR + rules");
    expect(fields).toMatchObject({ documentNumber: "SE/2026/0091", taxableAmount: 100000, gstAmount: 18000, totalAmount: 118000 });
    expect(fields.sources?.totalAmount?.ocr).toBe(true);
    expect(fields.warnings?.[0]).toMatch(/read by OCR/);
  });
});

// Tally-style layout (as in a real vendor invoice): labels in boxes with the value underneath,
// a tax-summary table after the real total, and an e-Way Bill page.
function tallyPdf(): Promise<Buffer> {
  return new Promise((resolve) => {
    const d = new PDFDocument({ size: "A4", margin: 30 });
    const chunks: Buffer[] = [];
    d.on("data", (c: Buffer) => chunks.push(c));
    d.on("end", () => resolve(Buffer.concat(chunks)));
    d.fontSize(9);
    const at = (t: string, x: number, y: number) => d.text(t, x, y, { lineBreak: false });
    at("TAX INVOICE", 260, 30);
    at("Aceone Universal Tech Private Limited", 30, 50); at("Invoice No.", 330, 50); at("e-Way Bill No.", 420, 50); at("Dated", 500, 50);
    at("Unit No. 336, Spaze ITech Park,", 30, 62); at("AOUT/26-27/583", 330, 62); at("342332165410", 420, 62); at("11-Sep-26", 500, 62);
    at("GSTIN/UIN: 06ABECA4675R1Z0", 30, 74); at("Reference No. & Date.", 330, 74);
    at("CIN: U46529HR2025PTC139790", 30, 98); at("Buyer's Order No.", 330, 98); at("Dated", 500, 98);
    at("E-Mail : accounts@example.in", 30, 110);
    at("Consignee (Ship to)", 30, 122); at("POAM2627/0000036", 330, 122); at("20-Aug-26", 500, 122);
    at("Buyer (Bill to) Arcatron Mobility Pvt Ltd GSTIN/UIN : 36AANCA5219P1Z4", 30, 150);
    at("1 Samsung TV 85\"", 30, 200); at("85287215", 250, 200); at("1,34,500.00", 480, 200);
    at("1,80,700.00", 480, 230);
    at("Freight & Cartage IGST", 150, 245); at("996511", 250, 245); at("12,750.00", 480, 245);
    at("IGST 18%", 180, 257); at("34,821.00", 480, 257);
    at("Total", 200, 280); at("4 Nos", 330, 280); at("₹ 2,28,271.00", 470, 280);
    at("Amount Chargeable (in words) INR Two Lakh Twenty Eight Thousand Two Hundred Seventy One Only", 30, 295);
    at("HSN/SAC", 30, 315); at("Taxable", 330, 315); at("IGST", 400, 315); at("Total", 480, 315);
    at("Value", 330, 325); at("Rate", 380, 325); at("Amount", 420, 325); at("Tax Amount", 480, 325);
    at("85287215", 30, 337); at("1,34,500.00", 330, 337); at("18%", 380, 337); at("24,210.00", 420, 337); at("24,210.00", 480, 337);
    at("Total", 280, 361); at("1,93,450.00", 330, 361); at("34,821.00", 420, 361); at("34,821.00", 480, 361);
    d.addPage().fontSize(9);
    at("e-Way Bill No. : 342332165410", 30, 50);
    at("Tot.Taxable Amt : 1,93,450.00", 30, 80); at("Other Amt :", 250, 80); at("Total Inv Amt : 2,28,271.00", 400, 80);
    at("IGST Amt : 34,821.00", 30, 92);
    d.end();
  });
}

describe("Tally-style invoice", () => {
  it("reads boxed fields and the real total, not the tax summary", async () => {
    const { fields } = await readLocally("INVOICE", { data: await tallyPdf(), mimeType: "application/pdf" });
    expect(fields).toMatchObject({
      documentNumber: "AOUT/26-27/583", // not the e-Way Bill No.
      documentDate: "2026-09-11",
      vendorName: "Aceone Universal Tech Private Limited",
      vendorGstin: "06ABECA4675R1Z0",
      referenceNumber: "POAM2627/0000036", // Buyer's Order No.
      taxableAmount: 193450,
      gstAmount: 34821,
      totalAmount: 228271,
    });
    expect(fields.sources?.totalAmount).toMatchObject({ page: 1 });
    expect(fields.sources?.totalAmount?.line).toContain("2,28,271.00");
  });
});
