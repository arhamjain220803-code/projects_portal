import { apiHandler } from "@/lib/auth";
import { matchVerifySchema } from "@/lib/validation";
import { verifyMatch } from "@/services/matching";

export const POST = apiHandler("match:verify", async (req, user, { id }) => {
  const { status, comment } = matchVerifySchema.parse(await req.json());
  return verifyMatch(id, status, comment, user);
});
