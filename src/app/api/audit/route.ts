import { apiHandler } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const GET = apiHandler("audit:view", async (req) => {
  const sp = req.nextUrl.searchParams;
  return prisma.auditLog.findMany({
    where: {
      ...(sp.get("entityType") ? { entityType: sp.get("entityType")! } : {}),
      ...(sp.get("entityId") ? { entityId: sp.get("entityId")! } : {}),
      ...(sp.get("projectId") ? { projectId: sp.get("projectId")! } : {}),
    },
    include: { user: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: Math.min(Number(sp.get("take") ?? 200), 1000),
  });
});
