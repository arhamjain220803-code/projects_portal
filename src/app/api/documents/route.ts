import { apiHandler } from "@/lib/auth";
import { DOC_TYPES } from "@/lib/constants";
import { badRequest } from "@/lib/errors";
import { saveDocument, type UploadTarget } from "@/services/documents";

/** Multipart upload: fields file, docType, projectId, [piId|poId|invoiceId]. */
export const POST = apiHandler("txn:write", async (req, user) => {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("No file uploaded");
  const docType = String(form.get("docType") ?? "OTHER");
  if (!(DOC_TYPES as readonly string[]).includes(docType)) throw badRequest("Invalid document type");
  const projectId = String(form.get("projectId") ?? "");
  if (!projectId) throw badRequest("projectId is required");
  const opt = (k: string) => (form.get(k) ? String(form.get(k)) : null);
  return saveDocument(
    file,
    { docType: docType as UploadTarget["docType"], projectId, piId: opt("piId"), poId: opt("poId"), invoiceId: opt("invoiceId") },
    user,
  );
});
