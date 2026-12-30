/**
 * Client-safe helpers that turn values read from a PI / PO / invoice document into form
 * pre-fill values. Pure functions - unit tested in tests/unit/prefill.test.ts.
 */

export interface ReadFields {
  documentNumber: string | null;
  documentDate: string | null;
  vendorName: string | null;
  vendorGstin: string | null;
  referenceNumber: string | null;
  storeName: string | null;
  taxableAmount: number | null;
  gstAmount: number | null;
  totalAmount: number | null;
  description: string | null;
  lineItems: Array<{ description: string; quantity: number | null; unitPrice: number | null; amount: number | null }>;
  /** Where each value was found (local reader only): page, line text and confidence. */
  sources?: Partial<Record<SourceField, FieldSource>>;
  /** Reader warnings, e.g. OCR used or low-confidence values. */
  warnings?: string[];
  pagesRead?: number;
}

export type SourceField =
  | "documentNumber"
  | "documentDate"
  | "vendorName"
  | "vendorGstin"
  | "referenceNumber"
  | "storeName"
  | "taxableAmount"
  | "gstAmount"
  | "totalAmount";

export interface FieldSource {
  page: number;
  line: string;
  /** 0-100. 100 = exact text from the PDF's text layer. */
  conf: number;
  ocr: boolean;
  /** OCR mix-ups (O/0, 1/l, Z/7 …) were corrected on this line. */
  corrected?: boolean;
  /** OCR confidence below LOCAL_MIN_CONFIDENCE: the user must check this value. */
  low?: boolean;
}

/** Display names for the fields a document reader can trace to a source line. */
export const FIELD_LABELS: Record<SourceField, string> = {
  documentNumber: "Document number",
  documentDate: "Date",
  vendorName: "Vendor",
  vendorGstin: "Vendor GSTIN",
  referenceNumber: "Reference number",
  storeName: "Store / site",
  taxableAmount: "Taxable amount",
  gstAmount: "GST",
  totalAmount: "Total",
};

/** "PO/MUM/2026-014" and "po mum 2026 014" compare equal. */
export function normRef(s: string | null | undefined): string {
  return (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Id of the single option whose number matches the reference, else null (no guess on ties). */
export function findByRef<T extends { id: string }>(options: T[], number: (o: T) => string, ref: string | null): string | null {
  const key = normRef(ref);
  if (!key) return null;
  const hits = options.filter((o) => normRef(number(o)) === key);
  return hits.length === 1 ? hits[0].id : null;
}

export function moneyStr(n: number | null | undefined): string {
  return n === null || n === undefined || !Number.isFinite(n) ? "" : n.toFixed(2);
}

export function dateStr(s: string | null | undefined): string {
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : "";
}

/**
 * Taxable + GST for an invoice form. If one of them is missing but the printed total is
 * present, the missing one is derived and flagged so the user checks it.
 */
export function invoiceAmounts(f: Pick<ReadFields, "taxableAmount" | "gstAmount" | "totalAmount">) {
  const warnings: string[] = [];
  let taxable = f.taxableAmount;
  let gst = f.gstAmount;
  const total = f.totalAmount;
  if (taxable === null && gst !== null && total !== null) {
    taxable = Math.round((total - gst) * 100) / 100;
    warnings.push("Taxable amount was not printed separately; it was worked out as total minus GST.");
  } else if (gst === null && taxable !== null && total !== null) {
    gst = Math.round((total - taxable) * 100) / 100;
    warnings.push("GST was not printed separately; it was worked out as total minus taxable amount.");
  }
  if (taxable !== null && gst !== null && total !== null && Math.abs(taxable + gst - total) > 1) {
    warnings.push(`Taxable + GST (${(taxable + gst).toFixed(2)}) does not equal the printed total (${total.toFixed(2)}). Check the amounts.`);
  }
  return { taxable: moneyStr(taxable), gst: moneyStr(gst), warnings };
}

/** Project whose store name or code appears in the printed store/location name - only when exactly one does. */
export function findProjectByStore<T extends { id: string; store: { name: string; code: string } }>(projects: T[], storeName: string | null): string | null {
  const text = (storeName ?? "").toUpperCase();
  if (!text.trim()) return null;
  const hits = projects.filter((p) => text.includes(p.store.name.toUpperCase()) || text.includes(p.store.code.toUpperCase()));
  return hits.length === 1 ? hits[0].id : null;
}
