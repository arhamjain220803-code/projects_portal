import { prisma, type Tx } from "@/lib/db";
import { CAPEX_BASES, DEFAULT_CAPEX_BASIS, SETTING_CAPEX_BASIS, type CapexBasis } from "@/lib/constants";
import { audit } from "@/lib/audit";

export async function getCapexBasis(db: Tx = prisma): Promise<CapexBasis> {
  const row = await db.setting.findUnique({ where: { key: SETTING_CAPEX_BASIS } });
  return (CAPEX_BASES as readonly string[]).includes(row?.value ?? "") ? (row!.value as CapexBasis) : DEFAULT_CAPEX_BASIS;
}

export async function setCapexBasis(basis: CapexBasis, userId: string) {
  return prisma.$transaction(async (tx) => {
    const before = await getCapexBasis(tx);
    await tx.setting.upsert({
      where: { key: SETTING_CAPEX_BASIS },
      update: { value: basis },
      create: { key: SETTING_CAPEX_BASIS, value: basis },
    });
    await audit(tx, { userId, action: "SETTING_UPDATED", entityType: "SETTING", entityId: SETTING_CAPEX_BASIS, before, after: basis });
    return basis;
  });
}
