/** Permanent deletion rules (src/services/deletion.ts). */
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { projectCapex } from "@/services/capex";
import { deleteCategory, deleteInvoice, deletePi, deletePo, deleteProject, deleteStore } from "@/services/deletion";
import { createInvoice, invoiceAction } from "@/services/invoices";
import { createPi } from "@/services/pis";
import { createPo } from "@/services/pos";
import { createProject } from "@/services/projects";

const dt = (s: string) => new Date(s + "T00:00:00Z");
const noDates = { startDate: null, submissionDate: null, approvalDate: null, completionDate: null };
let ADMIN: { id: string; role: string };
let TEAM: { id: string; role: string };
let FIN: { id: string; role: string };
let storeId: string;
let categoryId: string;
let projectId: string;
let piId: string;
let poId: string;
let invoiceId: string;

beforeAll(async () => {
  const mk = async (email: string, role: string) => {
    const u = await prisma.user.create({ data: { email, name: role, role, passwordHash: "x" } });
    return { id: u.id, role };
  };
  ADMIN = await mk("del-a@x.com", "ADMIN");
  TEAM = await mk("del-t@x.com", "PROJECT_TEAM");
  FIN = await mk("del-f@x.com", "FINANCE");
  storeId = (await prisma.store.create({ data: { code: "DEL01", name: "Delete Store" } })).id;
  const cat = await prisma.category.create({ data: { name: "Civil (del)" } });
  categoryId = cat.id;
  const sub = await prisma.subcategory.create({ data: { categoryId: cat.id, name: "Painting" } });
  projectId = (await createProject({ name: "Delete Project", storeId, formatId: null, startDate: dt("2026-08-01"), description: null, budget: "100000", ownerId: null, status: "ONGOING", categoryIds: [cat.id] }, TEAM)).id;
  const pc = await prisma.projectCategory.findFirstOrThrow({ where: { projectId } });
  piId = (await createPi({ projectId, projectCategoryId: pc.id, subcategoryId: sub.id, piNumber: "DEL-PI-1", piDate: dt("2026-08-02"), amount: "50000", description: null, ...noDates }, TEAM)).id;
  poId = (await createPo({ piId, poNumber: "DEL-PO-1", poDate: dt("2026-08-03"), vendorName: "Paint Co", amount: "50000", gstAmount: null, description: null, ...noDates }, TEAM)).po.id;
  invoiceId = (
    await createInvoice(
      { poIds: [poId], invoiceNumber: "DEL-INV-1", invoiceDate: dt("2026-09-01"), vendorName: "Paint Co", taxableAmount: "42372.88", gstAmount: "7627.12", totalAmount: "50000.00", remarks: null, ...noDates },
      TEAM,
    )
  ).invoice.id;
  await invoiceAction(invoiceId, { action: "SUBMIT", comment: null, date: null }, TEAM);
  await invoiceAction(invoiceId, { action: "APPROVE", comment: "ok", date: null }, FIN);
});

describe("deletion", () => {
  it("needs a reason", async () => {
    await expect(deleteInvoice(invoiceId, "", ADMIN)).rejects.toThrow(/reason/);
  });

  it("blocks records that others depend on", async () => {
    await expect(deleteProject(projectId, "test", ADMIN)).rejects.toThrow(/1 PI\(s\), 1 PO\(s\) and 1 invoice/);
    await expect(deletePi(piId, "test", ADMIN)).rejects.toThrow(/POs have been raised/);
    await expect(deletePo(poId, "test", ADMIN)).rejects.toThrow(/Invoices are linked/);
    await expect(deleteStore(storeId, "test", ADMIN)).rejects.toThrow(/Projects use this store/);
    await expect(deleteCategory(categoryId, "test", ADMIN)).rejects.toThrow(/Projects use this category/);
  });

  it("never deletes an approved invoice (CAPEX must not change silently)", async () => {
    await expect(deleteInvoice(invoiceId, "entered twice", ADMIN)).rejects.toThrow(/Revoke the approval first/);
    expect((await projectCapex(projectId)).approved.toFixed(2)).toBe("50000.00");
  });

  it("deletes after revoking, top-down, and keeps an audit copy", async () => {
    await invoiceAction(invoiceId, { action: "REVOKE", comment: "entered twice", date: null }, FIN);
    await deleteInvoice(invoiceId, "entered twice", ADMIN);
    await deletePo(poId, "entered twice", ADMIN);
    await deletePi(piId, "entered twice", ADMIN);
    await deleteProject(projectId, "test project", ADMIN);
    await deleteStore(storeId, "test store", ADMIN);
    await deleteCategory(categoryId, "test category", ADMIN);

    expect(await prisma.taxInvoice.findUnique({ where: { id: invoiceId } })).toBeNull();
    expect(await prisma.project.findUnique({ where: { id: projectId } })).toBeNull();
    expect(await prisma.subcategory.count({ where: { categoryId } })).toBe(0);

    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "INVOICE_DELETED", entityId: invoiceId } });
    expect(log.userId).toBe(ADMIN.id);
    expect(JSON.parse(log.before!)).toMatchObject({ invoiceNumber: "DEL-INV-1", reason: "entered twice" });
    // earlier history of the deleted project is kept
    expect(await prisma.auditLog.count({ where: { entityId: invoiceId, action: "INVOICE_APPROVE" } })).toBe(1);
  });
});
