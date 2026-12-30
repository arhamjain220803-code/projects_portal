import { apiHandler } from "@/lib/auth";
import { notFound } from "@/lib/errors";
import { DELETABLE, DELETERS, type Deletable } from "@/services/deletion";

/** DELETE /api/records/:type/:id?reason=... - permanent deletion (Admin only; rules in services/deletion.ts). */
export const DELETE = apiHandler("record:delete", async (req, user, { type, id }) => {
  if (!(DELETABLE as readonly string[]).includes(type)) throw notFound("Record type");
  return DELETERS[type as Deletable](id, req.nextUrl.searchParams.get("reason"), user);
});
