import bcrypt from "bcryptjs";
import type { z } from "zod";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { badRequest, notFound } from "@/lib/errors";
import type {
  categorySchema,
  formatSchema,
  storeSchema,
  subcategorySchema,
  userCreateSchema,
  userUpdateSchema,
} from "@/lib/validation";
import type { ActorRef } from "./types";

// ------------------------------------------------------------------ Stores
export const listStores = (includeInactive = false) =>
  prisma.store.findMany({ where: includeInactive ? {} : { active: true }, orderBy: { name: "asc" } });

export async function createStore(data: z.infer<typeof storeSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const store = await tx.store.create({ data });
    await audit(tx, { userId: actor.id, action: "STORE_CREATED", entityType: "STORE", entityId: store.id, after: store });
    return store;
  });
}

export async function updateStore(id: string, data: Partial<z.infer<typeof storeSchema>>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.store.findUnique({ where: { id } });
    if (!before) throw notFound("Store");
    const store = await tx.store.update({ where: { id }, data });
    await audit(tx, { userId: actor.id, action: "STORE_UPDATED", entityType: "STORE", entityId: id, before, after: store });
    return store;
  });
}

// ------------------------------------------------------------------ Project formats
export const listFormats = (includeInactive = false) =>
  prisma.projectFormat.findMany({ where: includeInactive ? {} : { active: true }, orderBy: { name: "asc" } });

export async function createFormat(data: z.infer<typeof formatSchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const f = await tx.projectFormat.create({ data });
    await audit(tx, { userId: actor.id, action: "FORMAT_CREATED", entityType: "PROJECT_FORMAT", entityId: f.id, after: f });
    return f;
  });
}

export async function updateFormat(id: string, data: Partial<z.infer<typeof formatSchema>>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.projectFormat.findUnique({ where: { id } });
    if (!before) throw notFound("Project format");
    const f = await tx.projectFormat.update({ where: { id }, data });
    await audit(tx, { userId: actor.id, action: "FORMAT_UPDATED", entityType: "PROJECT_FORMAT", entityId: id, before, after: f });
    return f;
  });
}

// ------------------------------------------------------------------ Categories / subcategories
export const listCategories = (includeInactive = false) =>
  prisma.category.findMany({
    where: includeInactive ? {} : { active: true },
    include: { subcategories: { where: includeInactive ? {} : { active: true }, orderBy: { name: "asc" } } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });

export async function createCategory(data: z.infer<typeof categorySchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const c = await tx.category.create({ data });
    await audit(tx, { userId: actor.id, action: "CATEGORY_CREATED", entityType: "CATEGORY", entityId: c.id, after: c });
    return c;
  });
}

export async function updateCategory(id: string, data: Partial<z.infer<typeof categorySchema>>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.category.findUnique({ where: { id } });
    if (!before) throw notFound("Category");
    const c = await tx.category.update({ where: { id }, data });
    await audit(tx, { userId: actor.id, action: "CATEGORY_UPDATED", entityType: "CATEGORY", entityId: id, before, after: c });
    return c;
  });
}

export async function createSubcategory(data: z.infer<typeof subcategorySchema>, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const cat = await tx.category.findUnique({ where: { id: data.categoryId } });
    if (!cat) throw badRequest("Category does not exist");
    const s = await tx.subcategory.create({ data });
    await audit(tx, { userId: actor.id, action: "SUBCATEGORY_CREATED", entityType: "SUBCATEGORY", entityId: s.id, after: s });
    return s;
  });
}

export async function updateSubcategory(id: string, data: { name?: string; active?: boolean }, actor: ActorRef) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.subcategory.findUnique({ where: { id } });
    if (!before) throw notFound("Subcategory");
    const s = await tx.subcategory.update({ where: { id }, data });
    await audit(tx, { userId: actor.id, action: "SUBCATEGORY_UPDATED", entityType: "SUBCATEGORY", entityId: id, before, after: s });
    return s;
  });
}

// ------------------------------------------------------------------ Users
const publicUser = { id: true, email: true, name: true, role: true, active: true, createdAt: true } as const;

export const listUsers = () => prisma.user.findMany({ select: publicUser, orderBy: { name: "asc" } });

export async function createUser(data: z.infer<typeof userCreateSchema>, actor: ActorRef) {
  const passwordHash = await bcrypt.hash(data.password, 10);
  return prisma.$transaction(async (tx) => {
    const u = await tx.user.create({ data: { email: data.email, name: data.name, role: data.role, passwordHash, mustChangePassword: true }, select: publicUser });
    await audit(tx, { userId: actor.id, action: "USER_CREATED", entityType: "USER", entityId: u.id, after: u });
    return u;
  });
}

export async function updateUser(id: string, data: z.infer<typeof userUpdateSchema>, actor: ActorRef) {
  if (id === actor.id && (data.active === false || (data.role && data.role !== "ADMIN"))) {
    throw badRequest("You cannot deactivate or demote your own account");
  }
  const { password, ...rest } = data;
  const update: Record<string, unknown> = { ...rest };
  if (password) {
    update.passwordHash = await bcrypt.hash(password, 10);
    update.mustChangePassword = true; // an Admin-set password is temporary
  }
  return prisma.$transaction(async (tx) => {
    const before = await tx.user.findUnique({ where: { id }, select: publicUser });
    if (!before) throw notFound("User");
    const u = await tx.user.update({ where: { id }, data: update, select: publicUser });
    await audit(tx, {
      userId: actor.id,
      action: password ? "USER_UPDATED_PASSWORD_RESET" : "USER_UPDATED",
      entityType: "USER",
      entityId: id,
      before,
      after: u,
    });
    return u;
  });
}
