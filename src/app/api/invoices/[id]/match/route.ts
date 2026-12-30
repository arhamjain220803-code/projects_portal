import { z } from "zod";
import { apiHandler } from "@/lib/auth";
import { runMatch } from "@/services/matching";

const schema = z.object({ useAi: z.boolean().optional(), documentId: z.string().optional() });

// AI extraction can take a while on large PDFs.
export const maxDuration = 120;

export const POST = apiHandler("match:run", async (req, user, { id }) => {
  const body = schema.parse(await req.json().catch(() => ({})));
  return runMatch(id, user, body);
});
