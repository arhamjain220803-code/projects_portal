/**
 * Deterministic invoice ↔ PO comparison (PRD §7.3). Pure function - no I/O - so it is
 * fully unit-testable. The AI module only *extracts* data from the document; the
 * decision logic lives here and is never allowed to approve an invoice.
 */
import { AMOUNT_TOLERANCE, type MatchStatus } from "../constants";
import { approxEqual, dec, sum } from "../money";
import { normalizeVendor } from "../vendor";

export type CheckResult = "MATCH" | "PARTIAL" | "MISMATCH" | "NOT_AVAILABLE";

export interface FieldCheck {
  field: string;
  label: string;
  invoiceValue: string | null;
  compareValue: string | null;
  result: CheckResult;
  note?: string;
}

export interface ExtractedInvoice {
  vendorName: string | null;
  vendorGstin?: string | null;
  invoiceNumber: string | null;
  invoiceDate?: string | null;
  poReference: string | null;
  taxableAmount: number | null;
  gstAmount: number | null;
  totalAmount: number | null;
  lineItems?: Array<{ description: string; quantity?: number | null; unitPrice?: number | null; amount: number | null }>;
}

export interface CompareInput {
  recorded: { vendorName: string; invoiceNumber: string; taxableAmount: string; gstAmount: string; totalAmount: string };
  extracted: ExtractedInvoice | null;
  pos: Array<{ poNumber: string; vendorName: string; amount: string; gstAmount: string | null; invoicedByOthers: string }>;
}

export interface CompareResult {
  status: MatchStatus;
  checks: FieldCheck[];
  summary: string;
}

export function vendorSimilarity(a: string, b: string): CheckResult {
  const na = normalizeVendor(a);
  const nb = normalizeVendor(b);
  if (!na || !nb) return "NOT_AVAILABLE";
  if (na === nb) return "MATCH";
  if (na.includes(nb) || nb.includes(na)) return "PARTIAL";
  const ta = new Set(na.split(" "));
  const tb = new Set(nb.split(" "));
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const jaccard = inter / new Set([...ta, ...tb]).size;
  return jaccard >= 0.5 ? "PARTIAL" : "MISMATCH";
}

const normRef = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const fmt = (v: unknown) => (v === null || v === undefined ? null : dec(v as string).toFixed(2));

function amountCheck(field: string, label: string, recorded: string, extracted: number | null | undefined): FieldCheck {
  if (extracted === null || extracted === undefined) return { field, label, invoiceValue: fmt(recorded), compareValue: null, result: "NOT_AVAILABLE", note: "Not extracted from document" };
  return {
    field,
    label,
    invoiceValue: fmt(recorded),
    compareValue: fmt(extracted),
    result: approxEqual(dec(recorded), dec(extracted), AMOUNT_TOLERANCE) ? "MATCH" : "MISMATCH",
    note: "Entered value vs value read from the document",
  };
}

export function compareInvoiceToPos(input: CompareInput): CompareResult {
  const { recorded, extracted, pos } = input;
  const checks: FieldCheck[] = [];

  // 1. Vendor name: document (or entered) vendor vs every linked PO vendor.
  const vendorSource = extracted?.vendorName || recorded.vendorName;
  const vendorResults = pos.map((po) => vendorSimilarity(vendorSource, po.vendorName));
  const worstVendor = vendorResults.includes("MISMATCH") ? "MISMATCH" : vendorResults.includes("PARTIAL") ? "PARTIAL" : vendorResults.length ? "MATCH" : "NOT_AVAILABLE";
  checks.push({ field: "vendorName", label: "Vendor name", invoiceValue: vendorSource, compareValue: pos.map((p) => p.vendorName).join(", "), result: worstVendor });
  if (extracted?.vendorName) {
    checks.push({ field: "vendorEntered", label: "Vendor (entered vs document)", invoiceValue: recorded.vendorName, compareValue: extracted.vendorName, result: vendorSimilarity(recorded.vendorName, extracted.vendorName) });
  }

  // 2. PO number quoted on the invoice.
  if (extracted?.poReference) {
    const ref = normRef(extracted.poReference);
    const hit = pos.some((p) => ref.includes(normRef(p.poNumber)) || normRef(p.poNumber).includes(ref));
    checks.push({ field: "poNumber", label: "PO number on invoice", invoiceValue: extracted.poReference, compareValue: pos.map((p) => p.poNumber).join(", "), result: hit ? "MATCH" : "MISMATCH" });
  } else {
    checks.push({ field: "poNumber", label: "PO number on invoice", invoiceValue: null, compareValue: pos.map((p) => p.poNumber).join(", "), result: "NOT_AVAILABLE", note: extracted ? "No PO reference found on the invoice" : "Document not extracted" });
  }

  // 3. Invoice number: entered vs document.
  if (extracted?.invoiceNumber) {
    checks.push({ field: "invoiceNumber", label: "Invoice number", invoiceValue: recorded.invoiceNumber, compareValue: extracted.invoiceNumber, result: normRef(recorded.invoiceNumber) === normRef(extracted.invoiceNumber) ? "MATCH" : "MISMATCH" });
  } else {
    checks.push({ field: "invoiceNumber", label: "Invoice number", invoiceValue: recorded.invoiceNumber, compareValue: null, result: "NOT_AVAILABLE", note: "Not extracted from document" });
  }

  // 4-6. Amounts: entered vs document.
  checks.push(amountCheck("totalAmount", "Invoice net value", recorded.totalAmount, extracted?.totalAmount));
  checks.push(amountCheck("taxableAmount", "Taxable amount", recorded.taxableAmount, extracted?.taxableAmount));
  checks.push(amountCheck("gstAmount", "GST amount", recorded.gstAmount, extracted?.gstAmount));

  // 7. Invoice value within PO value (cumulative across all invoices on these POs).
  const poTotal = sum(pos.map((p) => p.amount));
  const invoicedOthers = sum(pos.map((p) => p.invoicedByOthers));
  const cumulative = invoicedOthers.plus(dec(recorded.totalAmount));
  checks.push({
    field: "poValue",
    label: "Cumulative invoiced vs PO value",
    invoiceValue: cumulative.toFixed(2),
    compareValue: poTotal.toFixed(2),
    result: cumulative.lte(poTotal.plus(AMOUNT_TOLERANCE)) ? "MATCH" : "MISMATCH",
    note: invoicedOthers.gt(0) ? `Includes ${invoicedOthers.toFixed(2)} already invoiced on these POs` : undefined,
  });

  // 8. GST rate consistency with PO (when the PO records GST).
  const poGst = pos.every((p) => p.gstAmount !== null) ? sum(pos.map((p) => p.gstAmount)) : null;
  if (poGst !== null && poTotal.gt(0) && dec(recorded.taxableAmount).gt(0)) {
    const poRate = poGst.div(poTotal.minus(poGst)).times(100);
    const invRate = dec(recorded.gstAmount).div(dec(recorded.taxableAmount)).times(100);
    checks.push({ field: "gstRate", label: "GST rate vs PO", invoiceValue: invRate.toFixed(2) + "%", compareValue: poRate.toFixed(2) + "%", result: invRate.minus(poRate).abs().lte(0.5) ? "MATCH" : "PARTIAL" });
  } else {
    checks.push({ field: "gstRate", label: "GST rate vs PO", invoiceValue: null, compareValue: null, result: "NOT_AVAILABLE", note: "PO has no GST amount recorded" });
  }

  // 9. Line items (sum of extracted line amounts vs taxable). PO line items are not captured yet.
  if (extracted?.lineItems && extracted.lineItems.length > 0) {
    const lineSum = sum(extracted.lineItems.map((l) => (l.amount ?? 0).toString()));
    checks.push({ field: "lineItems", label: "Line items total vs taxable", invoiceValue: lineSum.toFixed(2), compareValue: fmt(recorded.taxableAmount), result: approxEqual(lineSum, dec(recorded.taxableAmount), AMOUNT_TOLERANCE) ? "MATCH" : "PARTIAL", note: `${extracted.lineItems.length} line item(s); PO line items not available for comparison` });
  } else {
    checks.push({ field: "lineItems", label: "Line items", invoiceValue: null, compareValue: null, result: "NOT_AVAILABLE" });
  }

  // Overall status.
  const results = checks.map((c) => c.result);
  let status: MatchStatus;
  if (results.includes("MISMATCH")) status = "MISMATCH";
  else if (results.includes("PARTIAL")) status = "PARTIALLY_MATCHED";
  else if (!extracted) status = "PARTIALLY_MATCHED"; // entered data agrees with PO, but the document itself was not read
  else {
    const critical = ["vendorName", "totalAmount", "invoiceNumber", "poValue"];
    status = checks.filter((c) => critical.includes(c.field)).every((c) => c.result === "MATCH") ? "MATCHED" : "PARTIALLY_MATCHED";
  }

  const counts = (r: CheckResult) => results.filter((x) => x === r).length;
  const summary = `${counts("MATCH")} matched, ${counts("PARTIAL")} partial, ${counts("MISMATCH")} mismatched, ${counts("NOT_AVAILABLE")} not available${extracted ? "" : " (rule-based check of entered data; document not read by AI)"}.`;
  return { status, checks, summary };
}
