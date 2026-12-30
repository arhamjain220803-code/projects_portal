import { apiHandler } from "@/lib/auth";
import { readDocument } from "@/services/documents";

/** Authenticated download. Files are never served from a public folder. */
export const GET = apiHandler("project:view", async (req, _user, { id }) => {
  const { doc, data } = await readDocument(id);
  const inline = req.nextUrl.searchParams.get("inline") === "1" && (doc.mimeType === "application/pdf" || doc.mimeType.startsWith("image/"));
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": doc.mimeType,
      "Content-Length": String(data.length),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(doc.originalName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
});
