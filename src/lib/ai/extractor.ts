/**
 * Pluggable invoice-extraction module (PRD §7). The rest of the app depends only on the
 * `InvoiceExtractor` interface, so the provider can be swapped or disabled via env vars.
 *
 *   AI_PROVIDER=local        -> free, offline: pdf.js text layer / Tesseract OCR + rules (local-reader.ts)
 *   AI_PROVIDER=deepseek-ocr -> self-hosted DeepSeek-OCR 2 + rules (ocr.ts)
 *   AI_PROVIDER=anthropic    -> Claude reads the PDF/image and returns structured fields
 *   AI_PROVIDER=none         -> extraction disabled (rule-based matching only)
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { ExtractedInvoice } from "../matching/compare";
import type { ReadFields } from "../prefill";
import { LocalReadError, readLocally } from "./local-reader";
import { OcrError, ocrConfigured, readWithDeepSeekOcr } from "./ocr";

export interface ExtractionOutput {
  provider: string;
  model: string | null;
  extracted: ExtractedInvoice;
  raw: unknown;
}

export interface InvoiceExtractor {
  readonly provider: string;
  extract(file: { data: Buffer; mimeType: string; fileName: string }): Promise<ExtractionOutput>;
}

export class ExtractionUnavailableError extends Error {}

// ---- Schema shared by the prompt (JSON schema) and the response validator (zod)
const nullableNumber = { type: ["number", "null"] };
const nullableString = { type: ["string", "null"] };

const EXTRACTION_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["vendorName", "vendorGstin", "invoiceNumber", "invoiceDate", "poReference", "taxableAmount", "gstAmount", "totalAmount", "lineItems"],
  properties: {
    vendorName: { ...nullableString, description: "Legal name of the supplier issuing the invoice" },
    vendorGstin: { ...nullableString, description: "Supplier GSTIN if printed" },
    invoiceNumber: { ...nullableString, description: "Tax invoice number exactly as printed" },
    invoiceDate: { ...nullableString, description: "Invoice date in YYYY-MM-DD" },
    poReference: { ...nullableString, description: "Purchase order number referenced on the invoice, if any" },
    taxableAmount: { ...nullableNumber, description: "Total taxable value before GST, in rupees" },
    gstAmount: { ...nullableNumber, description: "Total GST (CGST+SGST+IGST+cess), in rupees" },
    totalAmount: { ...nullableNumber, description: "Grand total payable including GST, in rupees" },
    lineItems: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["description", "quantity", "unitPrice", "amount"],
        properties: { description: { type: "string" }, quantity: nullableNumber, unitPrice: nullableNumber, amount: nullableNumber },
      },
    },
  },
} as const;

const ExtractionZod = z.object({
  vendorName: z.string().nullable(),
  vendorGstin: z.string().nullable(),
  invoiceNumber: z.string().nullable(),
  invoiceDate: z.string().nullable(),
  poReference: z.string().nullable(),
  taxableAmount: z.number().nullable(),
  gstAmount: z.number().nullable(),
  totalAmount: z.number().nullable(),
  lineItems: z.array(z.object({ description: z.string(), quantity: z.number().nullable(), unitPrice: z.number().nullable(), amount: z.number().nullable() })),
});

const SYSTEM_PROMPT = `You extract data from Indian GST tax invoices for an accounts-payable team.
Read the attached invoice and return the requested fields exactly as printed.
- Amounts are plain numbers in rupees without currency symbols or commas.
- If a field is not present or not legible, return null - never guess or compute a value that is not printed, except gstAmount which may be the sum of the printed CGST, SGST, IGST and cess lines.
- The PO reference is the buyer's purchase order number if the invoice quotes one.`;

type InputFile = { data: Buffer; mimeType: string; fileName: string };

function aiModel() {
  return process.env.AI_MODEL || "claude-opus-5-5";
}

/** Send one PDF/image to Claude with a JSON schema; returns the parsed JSON text and the model used. */
async function callStructured(client: Anthropic, file: InputFile, system: string, schema: unknown, instruction: string) {
  const b64 = file.data.toString("base64");
  let docBlock: Anthropic.Beta.BetaContentBlockParam;
  if (file.mimeType === "application/pdf") {
    docBlock = { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } };
  } else if (["image/png", "image/jpeg", "image/webp"].includes(file.mimeType)) {
    docBlock = { type: "image", source: { type: "base64", media_type: file.mimeType as "image/png" | "image/jpeg" | "image/webp", data: b64 } };
  } else {
    throw new ExtractionUnavailableError("Automatic reading supports PDF, PNG, JPEG and WEBP files only");
  }

  const response = await client.beta.messages.create({
    model: aiModel(),
    max_tokens: 16000,
    // Server-side refusal fallback: if the model declines, the API re-runs on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system,
    output_config: { effort: "medium", format: { type: "json_schema", schema: schema as Record<string, unknown> } },
    messages: [{ role: "user", content: [docBlock, { type: "text", text: instruction }] }],
  });

  if (response.stop_reason === "refusal") throw new Error("The AI model declined to process this document");
  if (response.stop_reason === "max_tokens") throw new Error("AI response was truncated; the document may be too long");
  const text = response.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")?.text;
  if (!text) throw new Error("AI returned no structured output");
  return { json: JSON.parse(text) as unknown, model: response.model };
}

class AnthropicExtractor implements InvoiceExtractor {
  readonly provider = "anthropic";
  private client = new Anthropic();

  async extract(file: InputFile): Promise<ExtractionOutput> {
    const { json, model } = await callStructured(this.client, file, SYSTEM_PROMPT, EXTRACTION_JSON_SCHEMA, `Extract the invoice fields from ${file.fileName}.`);
    const parsed = ExtractionZod.parse(json);
    return { provider: this.provider, model, extracted: parsed, raw: parsed };
  }
}

// ---------------------------------------------------------------------------------------
// Form pre-fill: read a PI / PO / tax invoice before the record is created, so users do
// not type amounts by hand. The result only pre-fills an editable form; nothing is saved
// or approved from it (docs/CLARIFICATIONS.md #21).

export const PREFILL_KINDS = ["PI", "PO", "INVOICE"] as const;
export type PrefillKind = (typeof PREFILL_KINDS)[number];

const PREFILL_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["documentNumber", "documentDate", "vendorName", "vendorGstin", "referenceNumber", "storeName", "taxableAmount", "gstAmount", "totalAmount", "description", "lineItems"],
  properties: {
    documentNumber: { ...nullableString, description: "The number of this document exactly as printed (PI / PO / invoice number)" },
    documentDate: { ...nullableString, description: "Date of this document in YYYY-MM-DD" },
    vendorName: { ...nullableString, description: "Supplier / vendor legal name" },
    vendorGstin: { ...nullableString, description: "Supplier GSTIN if printed" },
    referenceNumber: { ...nullableString, description: "Upstream reference quoted on the document: the PI/indent number on a PO, the PO number on an invoice" },
    storeName: { ...nullableString, description: "Store, site or delivery location name if printed" },
    taxableAmount: { ...nullableNumber, description: "Total before GST, in rupees" },
    gstAmount: { ...nullableNumber, description: "Total GST (CGST+SGST+IGST+cess), in rupees" },
    totalAmount: { ...nullableNumber, description: "Grand total including GST, in rupees" },
    description: { ...nullableString, description: "One-line summary of what is being purchased (max ~120 characters)" },
    lineItems: EXTRACTION_JSON_SCHEMA.properties.lineItems,
  },
} as const;

export const PrefillZod = z.object({
  documentNumber: z.string().nullable(),
  documentDate: z.string().nullable(),
  vendorName: z.string().nullable(),
  vendorGstin: z.string().nullable(),
  referenceNumber: z.string().nullable(),
  storeName: z.string().nullable(),
  taxableAmount: z.number().nullable(),
  gstAmount: z.number().nullable(),
  totalAmount: z.number().nullable(),
  description: z.string().nullable(),
  lineItems: ExtractionZod.shape.lineItems,
});
export type PrefillFields = z.infer<typeof PrefillZod>;

const PREFILL_DOC_NAMES: Record<PrefillKind, string> = {
  PI: "purchase indent (PI) / purchase requisition",
  PO: "purchase order (PO)",
  INVOICE: "GST tax invoice",
};

function prefillPrompt(kind: PrefillKind) {
  return `You read Indian procurement documents for a store-projects CAPEX team.
The attached file should be a ${PREFILL_DOC_NAMES[kind]}. Return the requested fields exactly as printed.
- Amounts are plain numbers in rupees without currency symbols or commas.
- If a field is not present or not legible, return null - never guess. gstAmount may be the sum of the printed CGST, SGST, IGST and cess lines.
- documentNumber is the number of this ${kind === "INVOICE" ? "invoice" : kind} itself, not of a referenced document.`;
}

function provider() {
  return (process.env.AI_PROVIDER || "none").trim().toLowerCase();
}

/**
 * Is automatic reading usable? Needs the provider AND its connection settings, so a half-configured
 * provider never breaks invoice matching (it falls back to rule-based comparison).
 *   anthropic    -> ANTHROPIC_API_KEY
 *   deepseek-ocr -> OCR_BASE_URL (self-hosted DeepSeek-OCR 2; see src/lib/ai/ocr.ts)
 *   local        -> nothing (runs on this server)
 */
export function aiConfigured() {
  if (provider() === "local") return true;
  if (provider() === "anthropic") return !!process.env.ANTHROPIC_API_KEY?.trim();
  if (provider() === "deepseek-ocr") return ocrConfigured();
  return false;
}

function notConfiguredMessage() {
  if (provider() === "anthropic") return "Automatic document reading needs an API key. Add ANTHROPIC_API_KEY to .env, then restart the portal.";
  if (provider() === "deepseek-ocr") return "Automatic document reading needs the DeepSeek-OCR server address. Set OCR_BASE_URL in .env, then restart the portal.";
  return "Automatic document reading is switched off. Set AI_PROVIDER in .env (\"local\", \"deepseek-ocr\" or \"anthropic\"), then restart the portal.";
}

export async function extractForPrefill(kind: PrefillKind, file: InputFile): Promise<{ fields: ReadFields; model: string }> {
  if (!aiConfigured()) throw new ExtractionUnavailableError(notConfiguredMessage());
  if (provider() === "local") return readLocally(kind, file);
  if (provider() === "deepseek-ocr") return readWithDeepSeekOcr(kind, file);
  const { json, model } = await callStructured(new Anthropic(), file, prefillPrompt(kind), PREFILL_JSON_SCHEMA, `Extract the fields from ${file.fileName}.`);
  return { fields: PrefillZod.parse(json), model };
}

/** Text-based readers (local, DeepSeek-OCR 2) for invoice matching, mapped to the matcher's shape. */
class TextReaderExtractor implements InvoiceExtractor {
  constructor(readonly provider: "local" | "deepseek-ocr") {}
  async extract(file: InputFile): Promise<ExtractionOutput> {
    const { fields, model } = this.provider === "local" ? await readLocally("INVOICE", file) : await readWithDeepSeekOcr("INVOICE", file);
    const extracted: ExtractedInvoice = {
      vendorName: fields.vendorName,
      vendorGstin: fields.vendorGstin,
      invoiceNumber: fields.documentNumber,
      invoiceDate: fields.documentDate,
      poReference: fields.referenceNumber,
      taxableAmount: fields.taxableAmount,
      gstAmount: fields.gstAmount,
      totalAmount: fields.totalAmount,
      lineItems: fields.lineItems,
    };
    return { provider: this.provider, model, extracted, raw: fields };
  }
}

export function getExtractor(): InvoiceExtractor | null {
  if (!aiConfigured()) return null;
  const p = provider();
  return p === "local" || p === "deepseek-ocr" ? new TextReaderExtractor(p) : new AnthropicExtractor();
}

export function describeAiError(err: unknown): string {
  if (err instanceof ExtractionUnavailableError || err instanceof OcrError || err instanceof LocalReadError) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return "AI provider authentication failed - check ANTHROPIC_API_KEY";
  if (err instanceof Anthropic.RateLimitError) return "AI provider rate limit reached - try again shortly";
  if (err instanceof Anthropic.BadRequestError) return `AI request rejected: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the AI provider";
  if (err instanceof Anthropic.APIError) return `AI provider error (${err.status})`;
  if (err instanceof z.ZodError || err instanceof SyntaxError) return "AI returned data in an unexpected format";
  return err instanceof Error ? err.message : "Unknown AI error";
}
