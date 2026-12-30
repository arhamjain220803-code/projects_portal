import { prisma } from "@/lib/db";

/** Options used by filter bars and forms. */
export async function filterOptions() {
  const [stores, categories] = await Promise.all([
    prisma.store.findMany({ where: { active: true }, select: { id: true, name: true, code: true }, orderBy: { name: "asc" } }),
    prisma.category.findMany({
      where: { active: true },
      select: { id: true, name: true, subcategories: { where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } } },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
  ]);
  return { stores, categories };
}

/** Projects with their enabled categories → subcategories, for cascading PI form selects. */
export function projectHierarchy() {
  return prisma.project.findMany({
    where: { status: { notIn: ["CANCELLED", "COMPLETED"] } },
    select: {
      id: true,
      name: true,
      store: { select: { name: true, code: true } },
      categories: {
        select: {
          id: true,
          category: { select: { id: true, name: true, subcategories: { where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } } } },
        },
      },
    },
    orderBy: { name: "asc" },
  });
}

/** POs that can still be invoiced, for the invoice form. */
export function invoiceablePos() {
  return prisma.purchaseOrder.findMany({
    where: { status: { notIn: ["CANCELLED", "REJECTED"] } },
    select: {
      id: true,
      poNumber: true,
      vendorName: true,
      amount: true,
      projectId: true,
      project: { select: { name: true } },
      pi: { select: { piNumber: true, projectCategoryId: true, subcategoryId: true, subcategory: { select: { name: true } }, projectCategory: { select: { category: { select: { name: true } } } } } },
    },
    orderBy: { poDate: "desc" },
  });
}
