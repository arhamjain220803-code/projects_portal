import { apiHandler } from "@/lib/auth";
import { badRequest } from "@/lib/errors";
import { aiConfigured, describeAiError, extractForPrefill, PREFILL_KINDS, type PrefillKind } from "@/lib/ai/extractor";
import { readUpload } from "@/services/documents";

export const maxDuration = 60; // Vercel Hobby limit; OCR of a few pages takes ~2-10 s

/** GET: is automatic document reading switched on? */
export const GET = apiHandler("txn:write", async () => ({ enabled: aiConfigured() }));

/**
 * POST multipart {file, kind: PI|PO|INVOICE}: read the document and return field values to
 * pre-fill the create form. Nothing is stored or saved here - the user reviews the values,
 * and the file is attached to the record only when the form is saved.
 */
export const POST = apiHandler("txn:write", async (req) => {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("No file uploaded");
  const kind = String(form.get("kind") ?? "");
  if (!(PREFILL_KINDS as readonly string[]).includes(kind)) throw badRequest("kind must be PI, PO or INVOICE");
  const { buf, mimeType, originalName } = await readUpload(file);
  try {
    return await extractForPrefill(kind as PrefillKind, { data: buf, mimeType, fileName: originalName });
  } catch (err) {
    throw badRequest(describeAiError(err));
  }
});
