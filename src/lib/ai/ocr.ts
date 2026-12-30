/**
 * DeepSeek-OCR 2 provider (AI_PROVIDER=deepseek-ocr).
 *
 * DeepSeek-OCR 2 is an open-weight model you host yourself (e.g. `vllm serve deepseek-ai/DeepSeek-OCR-2`),
 * which exposes an OpenAI-compatible /v1/chat/completions endpoint. It returns the page as text
 * (markdown / HTML tables), so fields are then pulled out by:
 *   1. an optional OpenAI-compatible "structuring" model (STRUCTURE_* env vars) returning JSON, or
 *   2. the built-in rule-based parser (src/lib/ai/parse-text.ts) - used when (1) is not configured or fails.
 * Documents never leave your network unless you point STRUCTURE_BASE_URL at an external service.
 */
import { z } from "zod";
import type { ReadFields } from "../prefill";
import { parseDocumentText, type DocKind } from "./parse-text";

const env = (k: string) => process.env[k]?.trim() || "";

export function ocrConfigured() {
  return !!env("OCR_BASE_URL");
}

export class OcrError extends Error {}

function endpoint(base: string, path: string) {
  return base.replace(/\/+$/, "") + path;
}

async function chat(base: string, key: string, body: Record<string, unknown>, timeoutMs: number) {
  let res: Response;
  try {
    res = await fetch(endpoint(base, "/chat/completions"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new OcrError(timedOut ? `No reply from ${base} within ${timeoutMs / 1000}s` : `Could not reach ${base} - is the server running?`);
  }
  const text = await res.text();
  if (!res.ok) throw new OcrError(`Server at ${base} returned ${res.status}: ${text.slice(0, 200)}`);
  try {
    const content = (JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error();
    return content;
  } catch {
    throw new OcrError(`Unexpected reply from ${base}`);
  }
}

/** PDF -> PNG pages (first OCR_MAX_PAGES); images pass through. */
async function toImages(data: Buffer, mimeType: string): Promise<Array<{ mime: string; data: Buffer }>> {
  if (["image/png", "image/jpeg", "image/webp"].includes(mimeType)) return [{ mime: mimeType, data }];
  if (mimeType !== "application/pdf") throw new OcrError("Automatic reading supports PDF, PNG, JPEG and WEBP files only");
  const maxPages = Math.max(1, Number(env("OCR_MAX_PAGES") || 3));
  const { pdf } = await import("pdf-to-img");
  const pages: Array<{ mime: string; data: Buffer }> = [];
  try {
    for await (const png of await pdf(data, { scale: 2 })) {
      pages.push({ mime: "image/png", data: png });
      if (pages.length >= maxPages) break;
    }
  } catch {
    throw new OcrError("Could not open the PDF (it may be damaged or password-protected)");
  }
  if (pages.length === 0) throw new OcrError("The PDF has no pages");
  return pages;
}

/** Run DeepSeek-OCR 2 on every page and return the combined text. */
export async function ocrDocument(file: { data: Buffer; mimeType: string }): Promise<string> {
  const base = env("OCR_BASE_URL");
  if (!base) throw new OcrError("OCR_BASE_URL is not set");
  const model = env("OCR_MODEL") || "deepseek-ai/DeepSeek-OCR-2";
  const prompt = env("OCR_PROMPT") || "<|grounding|>Convert the document to markdown.";
  const pages = await toImages(file.data, file.mimeType);
  const texts: string[] = [];
  for (const p of pages) {
    texts.push(
      await chat(
        base,
        env("OCR_API_KEY"),
        {
          model,
          temperature: 0,
          max_tokens: 8192,
          messages: [
            {
              role: "user",
              content: [
                { type: "image_url", image_url: { url: `data:${p.mime};base64,${p.data.toString("base64")}` } },
                { type: "text", text: prompt },
              ],
            },
          ],
        },
        Number(env("OCR_TIMEOUT_SECONDS") || 120) * 1000,
      ),
    );
  }
  return texts.join("\n\n");
}

// ---- optional structuring step (OpenAI-compatible JSON mode, e.g. DeepSeek API deepseek-chat or a local model)

const num = z.number().nullable().catch(null);
const str = z.string().nullable().catch(null);
const StructuredZod = z.object({
  documentNumber: str,
  documentDate: str,
  vendorName: str,
  vendorGstin: str,
  referenceNumber: str,
  storeName: str,
  taxableAmount: num,
  gstAmount: num,
  totalAmount: num,
  description: str,
  lineItems: z
    .array(z.object({ description: z.string(), quantity: num, unitPrice: num, amount: num }))
    .catch([]),
});

const DOC_NAME: Record<DocKind, string> = { PI: "purchase indent (PI)", PO: "purchase order (PO)", INVOICE: "GST tax invoice" };

async function structure(text: string, kind: DocKind): Promise<ReadFields> {
  const system = `You convert OCR text of an Indian ${DOC_NAME[kind]} into json. Reply with one json object with exactly these keys:
documentNumber (this document's own number), documentDate (YYYY-MM-DD; numeric dates are DD/MM/YYYY), vendorName (the supplier, not the buyer),
vendorGstin, referenceNumber (${kind === "INVOICE" ? "the PO number quoted" : kind === "PO" ? "the PI/indent number quoted" : "null"}), storeName (delivery site/store),
taxableAmount, gstAmount (CGST+SGST+IGST+cess), totalAmount (grand total incl. GST), description (one-line summary),
lineItems (array of {description, quantity, unitPrice, amount}).
Amounts are plain numbers in rupees. Use null for anything not printed - never guess.`;
  const content = await chat(
    env("STRUCTURE_BASE_URL"),
    env("STRUCTURE_API_KEY"),
    {
      model: env("STRUCTURE_MODEL") || "deepseek-chat",
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: text.slice(0, 60000) },
      ],
    },
    90_000,
  );
  const parsed = StructuredZod.parse(JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, "")));
  return parsed;
}

/** OCR the document, then pull out the form fields. */
export async function readWithDeepSeekOcr(kind: DocKind, file: { data: Buffer; mimeType: string }): Promise<{ fields: ReadFields; model: string }> {
  const text = await ocrDocument(file);
  if (!text.trim()) throw new OcrError("No text was found in the document");
  const ocrModel = env("OCR_MODEL") || "deepseek-ai/DeepSeek-OCR-2";
  if (env("STRUCTURE_BASE_URL")) {
    try {
      const fields = await structure(text, kind);
      return { fields, model: `${ocrModel} + ${env("STRUCTURE_MODEL") || "deepseek-chat"}` };
    } catch {
      /* fall back to the rule-based parser below */
    }
  }
  return { fields: parseDocumentText(text, kind), model: `${ocrModel} + rules` };
}
