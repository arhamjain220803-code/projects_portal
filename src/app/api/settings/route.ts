import { apiHandler } from "@/lib/auth";
import { settingsSchema } from "@/lib/validation";
import { getCapexBasis, setCapexBasis } from "@/services/settings";

export const GET = apiHandler("project:view", async () => ({ capexBasis: await getCapexBasis() }));
export const PUT = apiHandler("master:write", async (req, user) => {
  const { capexBasis } = settingsSchema.parse(await req.json());
  return { capexBasis: await setCapexBasis(capexBasis, user.id) };
});
