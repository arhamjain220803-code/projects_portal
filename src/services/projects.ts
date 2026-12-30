import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { dec, ZERO } from "@/lib/money";
import type { Filters, projectCategorySchema, projectSchema, projectUpdateSchema } from "@/lib/validation";
import { capexBreakdown, capexByProject } from "./capex";
import type { ActorRef } from "./types";

/** PI/PO statuses excluded from "value" totals. */
export const INACTIVE_DOC_STATUSES = ["CANCELLED", "REJECTED"];

async function assertMasters(tx: Prisma.TransactionClient, data: { storeId?: string; formatId?: string | null; ownerId?: string | null }) {
  if (data.storeId) {
    const s = await tx.store.findUnique({ where: { id: data.storeId } });
    if (!s || !s.active) throw badRequest("Selected store does not exist or is inactive");
  }
  if (data.formatId) {
    const f = await tx.projectFormat.findUnique({ where: { id: data.formatId } });
    if (!f || !f.active) throw badRequest("Selected project format does not exist or is inactive");
  }
  if (data.ownerId) {
    const u = await tx.user.findUnique({ where: { id: data.ownerId } });
    if (!u || !u.active) throw badRequest("Selected project owner does not exist or is inactive");
  }
}

export async function createProject(input: z.infer<typeof projectSchema>, actor: ActorRef) {
  const { categoryIds, ...data } = input;
  return prisma.$transaction(async (tx) => {
    await assertMasters(tx, data);
    const project = await tx.project.create({ data: { ...data, createdById: actor.id } });
    for (const categoryId of new Set(categoryIds ?? [])) {
      const cat = await tx.category.findUnique({ where: { id: categoryId } });
      if (!cat || !cat.active) throw badRequest("One of the selected categories does not exist or is inactive");
      await tx.projectCategory.create({ data: { projectId: project.id, categoryId } });
    }
    await audit(tx, { userId: actor.id, action: "PROJECT_CREATED", entityType: "PROJECT", entityId: project.id, projectId: project.id, after: { ...project, categoryIds } });
    return project;
  });
}

export async function updateProject(id: string, data: z.infer<typeof projectUpdateSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.project.findUnique({ where: { id } });
    if (!before) throw notFound("Project");
    await assertMasters(tx, data);
    const project = await tx.project.update({ where: { id }, data });
    await audit(tx, { userId: actor.id, action: "PROJECT_UPDATED", entityType: "PROJECT", entityId: id, projectId: id, before, after: project });
    return project;
  });
}

export async function addProjectCategory(projectId: string, data: z.infer<typeof projectCategorySchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const project = await tx.project.findUnique({ where: { id: projectId } });
    if (!project) throw notFound("Project");
    const cat = await tx.category.findUnique({ where: { id: data.categoryId } });
    if (!cat || !cat.active) throw badRequest("Category does not exist or is inactive");
    const existing = await tx.projectCategory.findUnique({ where: { projectId_categoryId: { projectId, categoryId: data.categoryId } } });
    if (existing) throw conflict(`Category "${cat.name}" is already added to this project`);
    const pc = await tx.projectCategory.create({ data: { projectId, categoryId: data.categoryId, budget: data.budget } });
    await audit(tx, { userId: actor.id, action: "PROJECT_CATEGORY_ADDED", entityType: "PROJECT_CATEGORY", entityId: pc.id, projectId, after: { ...pc, categoryName: cat.name } });
    return pc;
  });
}

export async function updateProjectCategoryBudget(projectCategoryId: string, budget: string | null, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.projectCategory.findUnique({ where: { id: projectCategoryId } });
    if (!before) throw notFound("Project category");
    const pc = await tx.projectCategory.update({ where: { id: projectCategoryId }, data: { budget } });
    await audit(tx, { userId: actor.id, action: "PROJECT_CATEGORY_UPDATED", entityType: "PROJECT_CATEGORY", entityId: pc.id, projectId: pc.projectId, before, after: pc });
    return pc;
  });
}

export async function removeProjectCategory(projectCategoryId: string, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const pc = await tx.projectCategory.findUnique({ where: { id: projectCategoryId }, include: { _count: { select: { pis: true, invoices: true } } } });
    if (!pc) throw notFound("Project category");
    if (pc._count.pis > 0 || pc._count.invoices > 0) throw conflict("Cannot remove a category that already has PIs or invoices");
    await tx.projectCategory.delete({ where: { id: projectCategoryId } });
    await audit(tx, { userId: actor.id, action: "PROJECT_CATEGORY_REMOVED", entityType: "PROJECT_CATEGORY", entityId: pc.id, projectId: pc.projectId, before: pc });
  });
}

/** Build a Prisma where-clause for projects from dashboard/report filters. */
export function projectWhere(f: Partial<Filters>): Prisma.ProjectWhereInput {
  const where: Prisma.ProjectWhereInput = {};
  if (f.projectId) where.id = f.projectId;
  if (f.storeId) where.storeId = f.storeId;
  if (f.status) where.status = f.status;
  if (f.startFrom || f.startTo) where.startDate = { ...(f.startFrom ? { gte: f.startFrom } : {}), ...(f.startTo ? { lte: f.startTo } : {}) };
  if (f.categoryId) where.categories = { some: { categoryId: f.categoryId } };
  if (f.search) {
    // SQLite LIKE is already case-insensitive; PostgreSQL needs mode: insensitive (not in the SQLite client types).
    const c = (process.env.DATABASE_URL ?? "").startsWith("postgres") ? ({ contains: f.search, mode: "insensitive" } as unknown as { contains: string }) : { contains: f.search };
    where.OR = [{ name: c }, { store: { name: c } }, { store: { code: c } }];
  }
  return where;
}

/** Projects with live financial totals - used by dashboard table, project list and exports. */
export async function listProjectsWithTotals(f: Partial<Filters> = {}) {
  const projects = await prisma.project.findMany({
    where: projectWhere(f),
    include: { store: true, format: true, owner: { select: { id: true, name: true } } },
    orderBy: [{ startDate: "desc" }],
  });
  const ids = projects.map((p) => p.id);
  const [{ byProject: capex, basis }, piSums, poSums, invSums] = await Promise.all([
    capexByProject(ids),
    prisma.purchaseIndent.groupBy({ by: ["projectId"], where: { projectId: { in: ids }, status: { notIn: INACTIVE_DOC_STATUSES } }, _sum: { amount: true } }),
    prisma.purchaseOrder.groupBy({ by: ["projectId"], where: { projectId: { in: ids }, status: { notIn: INACTIVE_DOC_STATUSES } }, _sum: { amount: true } }),
    prisma.taxInvoice.groupBy({ by: ["projectId"], where: { projectId: { in: ids }, approvalStatus: { not: "REJECTED" } }, _sum: { totalAmount: true } }),
  ]);
  const piMap = new Map(piSums.map((r) => [r.projectId, dec(r._sum.amount)]));
  const poMap = new Map(poSums.map((r) => [r.projectId, dec(r._sum.amount)]));
  const invMap = new Map(invSums.map((r) => [r.projectId, dec(r._sum.totalAmount)]));
  return {
    basis,
    rows: projects.map((p) => ({
      ...p,
      totals: {
        pi: piMap.get(p.id) ?? ZERO,
        po: poMap.get(p.id) ?? ZERO,
        invoice: invMap.get(p.id) ?? ZERO,
        approvedCapex: capex.get(p.id)?.approved ?? ZERO,
        pendingCapex: capex.get(p.id)?.pending ?? ZERO,
      },
    })),
  };
}

/** Everything the project workspace page needs. */
export async function getProjectWorkspace(id: string) {
  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      store: true,
      format: true,
      owner: { select: { id: true, name: true } },
      createdBy: { select: { id: true, name: true } },
      categories: {
        include: { category: { include: { subcategories: { where: { active: true }, orderBy: { name: "asc" } } } } },
        orderBy: { category: { sortOrder: "asc" } },
      },
    },
  });
  if (!project) throw notFound("Project");

  const [pis, pos, invoices, documents, emails, activity, breakdown, totals] = await Promise.all([
    prisma.purchaseIndent.findMany({
      where: { projectId: id },
      include: { subcategory: true, projectCategory: { include: { category: true } }, _count: { select: { pos: true } } },
      orderBy: { piDate: "desc" },
    }),
    prisma.purchaseOrder.findMany({
      where: { projectId: id },
      include: { pi: { include: { subcategory: true, projectCategory: { include: { category: true } } } }, _count: { select: { invoiceLinks: true } } },
      orderBy: { poDate: "desc" },
    }),
    prisma.taxInvoice.findMany({
      where: { projectId: id },
      include: { subcategory: true, projectCategory: { include: { category: true } }, poLinks: { include: { po: { select: { id: true, poNumber: true } } } }, payments: true },
      orderBy: { invoiceDate: "desc" },
    }),
    prisma.document.findMany({ where: { projectId: id }, include: { uploadedBy: { select: { name: true } } }, orderBy: { createdAt: "desc" } }),
    prisma.emailCommunication.findMany({ where: { projectId: id }, include: { verifiedBy: { select: { name: true } } }, orderBy: { emailDate: "desc" } }),
    prisma.auditLog.findMany({ where: { projectId: id }, include: { user: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 200 }),
    capexBreakdown(id),
    listProjectsWithTotals({ projectId: id }),
  ]);

  return { project, pis, pos, invoices, documents, emails, activity, breakdown, totals: totals.rows[0]?.totals, basis: totals.basis };
}
