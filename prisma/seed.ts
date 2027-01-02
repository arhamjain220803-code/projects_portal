/**
 * Seed data.
 *
 *   npm run db:seed        -> master lists only (categories, subcategories, formats, CAPEX setting).
 *                             Safe for production: no users, no sample data; skips lists that already exist.
 *   npm run db:seed:demo   -> master lists + demo users and sample projects, for local testing only
 *                             (only on an empty database). Runs through the real service layer.
 */
import bcrypt from "bcryptjs";
import { prisma } from "../src/lib/db";
import { createInvoice, invoiceAction } from "../src/services/invoices";
import { addAdvance, addPayment } from "../src/services/payments";
import { createPi, piAction } from "../src/services/pis";
import { createPo, poAction } from "../src/services/pos";
import { createProject } from "../src/services/projects";

const PASSWORD = "Password@123"; // development only - change after first login

const CATEGORIES: Record<string, string[]> = {
  "Civil Work": ["Flooring", "False Ceiling", "Masonry", "Painting", "Labour"],
  Electrical: ["Wiring", "Lighting", "Electrical Panels", "Installation", "Labour"],
  Furniture: ["Display Units", "Cash Counter", "Storage", "Seating"],
  HVAC: ["Air Conditioning Units", "Ducting", "Installation"],
  Signage: ["Facade Signage", "Internal Signage", "Digital Displays"],
  "Visual Merchandising": ["Props", "Graphics", "Mannequins"],
  "IT & Networking": ["POS Hardware", "Networking", "CCTV", "Software"],
  Maintenance: ["Repairs", "AMC"],
  "Other Expenses": ["Permits & Fees", "Miscellaneous"],
};

const d = (s: string) => new Date(s + "T00:00:00.000Z");
/** Split a GST-inclusive total at 18% into taxable + GST that add up exactly. */
function gst18(total: number) {
  const taxable = Math.round((total / 1.18) * 100) / 100;
  return { taxableAmount: taxable.toFixed(2), gstAmount: (total - taxable).toFixed(2), totalAmount: total.toFixed(2) };
}

/** Production-safe: create the master lists if they are missing. */
async function seedMasters() {
  if (!(await prisma.setting.findUnique({ where: { key: "capex.basis" } }))) await prisma.setting.create({ data: { key: "capex.basis", value: "TOTAL" } });
  if ((await prisma.projectFormat.count()) === 0) {
    await prisma.projectFormat.createMany({ data: [{ name: "High Street", description: "Standalone high-street store" }, { name: "Mall", description: "Shop-in-mall" }, { name: "Shop-in-Shop" }] });
  }
  if ((await prisma.category.count()) === 0) {
    let order = 0;
    for (const [name, subs] of Object.entries(CATEGORIES)) {
      const c = await prisma.category.create({ data: { name, sortOrder: order++ } });
      await prisma.subcategory.createMany({ data: subs.map((s) => ({ categoryId: c.id, name: s })) });
    }
  }
  await bootstrapAdmin();
  console.log("Master lists ready. Create logins with: npm run users:import -- users.csv");
}

/**
 * First Admin for a brand-new database (e.g. on Vercel, which has no command line):
 * set BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME and BOOTSTRAP_ADMIN_PASSWORD in the hosting settings.
 * Only runs while the database has no users; the password is temporary (must be changed at first sign-in).
 */
async function bootstrapAdmin() {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? "";
  if (!email || (await prisma.user.count()) > 0) return;
  if (password.length < 10) {
    console.log("BOOTSTRAP_ADMIN_PASSWORD must be at least 10 characters - first Admin not created.");
    return;
  }
  const name = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || email;
  const u = await prisma.user.create({ data: { email, name, role: "ADMIN", passwordHash: await bcrypt.hash(password, 10), mustChangePassword: true } });
  await prisma.auditLog.create({ data: { userId: null, action: "USER_CREATED", entityType: "USER", entityId: u.id, after: JSON.stringify({ email, name, role: "ADMIN", source: "bootstrap" }) } });
  console.log(`First Admin created: ${email} (temporary password from BOOTSTRAP_ADMIN_PASSWORD - remove that setting now).`);
}

async function main() {
  if (!process.argv.includes("--demo")) return seedMasters();
  if ((await prisma.user.count()) > 0 || (await prisma.category.count()) > 0) {
    console.log("Demo seed skipped: the database is not empty. Run `npm run db:reset` first (local only).");
    return;
  }
  const hash = await bcrypt.hash(PASSWORD, 10);
  const mk = (email: string, name: string, role: string) => prisma.user.create({ data: { email, name, role, passwordHash: hash } });
  const admin = await mk("admin@example.com", "Asha Admin", "ADMIN");
  const team = await mk("project@example.com", "Prakash Projects", "PROJECT_TEAM");
  const finance = await mk("finance@example.com", "Farah Finance", "FINANCE");
  await mk("management@example.com", "Mohan Management", "MANAGEMENT");

  await prisma.setting.create({ data: { key: "capex.basis", value: "TOTAL" } });

  const [pune, mumbai, blr] = await Promise.all([
    prisma.store.create({ data: { code: "PUN01", name: "Pune Store", city: "Pune", state: "Maharashtra" } }),
    prisma.store.create({ data: { code: "MUM03", name: "Mumbai Andheri Store", city: "Mumbai", state: "Maharashtra" } }),
    prisma.store.create({ data: { code: "BLR02", name: "Bengaluru Indiranagar Store", city: "Bengaluru", state: "Karnataka" } }),
  ]);
  const [highStreet, mall] = await Promise.all([
    prisma.projectFormat.create({ data: { name: "High Street", description: "Standalone high-street store" } }),
    prisma.projectFormat.create({ data: { name: "Mall", description: "Shop-in-mall" } }),
    prisma.projectFormat.create({ data: { name: "Shop-in-Shop" } }),
  ]);

  const cats: Record<string, { id: string; subs: Record<string, string> }> = {};
  let order = 0;
  for (const [name, subs] of Object.entries(CATEGORIES)) {
    const c = await prisma.category.create({ data: { name, sortOrder: order++ } });
    cats[name] = { id: c.id, subs: {} };
    for (const s of subs) cats[name].subs[s] = (await prisma.subcategory.create({ data: { categoryId: c.id, name: s } })).id;
  }

  const T = { id: team.id, role: "PROJECT_TEAM" };
  const F = { id: finance.id, role: "FINANCE" };

  // ---- Project 1: Pune Store - reproduces the PRD §8.2 CAPEX example
  const p1 = await createProject(
    {
      name: "Pune Store",
      storeId: pune.id,
      formatId: highStreet.id,
      startDate: d("2026-08-01"),
      description: "New high-street store fit-out.",
      budget: "500000",
      ownerId: team.id,
      status: "ONGOING",
      categoryIds: [cats["Electrical"].id, cats["Civil Work"].id, cats["Furniture"].id, cats["Signage"].id],
    },
    T,
  );
  const pc = async (projectId: string, cat: string) => (await prisma.projectCategory.findFirstOrThrow({ where: { projectId, categoryId: cats[cat].id } })).id;

  const piE = await createPi({ projectId: p1.id, projectCategoryId: await pc(p1.id, "Electrical"), subcategoryId: cats.Electrical.subs["Wiring"], piNumber: "PI/PUN/26/001", piDate: d("2026-08-03"), amount: "260000", description: "Electrical wiring & lighting", startDate: d("2026-08-03"), submissionDate: null, approvalDate: null, completionDate: null }, T);
  await piAction(piE.id, { action: "SUBMIT", comment: null, date: d("2026-08-04") }, T);
  await piAction(piE.id, { action: "APPROVE", comment: null, date: d("2026-08-06") }, F);
  const { po: poE } = await createPo({ piId: piE.id, poNumber: "PO/PUN/26/101", poDate: d("2026-08-08"), vendorName: "Sparkline Electricals Pvt Ltd", amount: "250000", gstAmount: "38135.59", description: null, startDate: d("2026-08-08"), submissionDate: null, approvalDate: null, completionDate: null }, T);
  await poAction(poE.id, { action: "SUBMIT", comment: null, date: d("2026-08-08") }, T);
  await poAction(poE.id, { action: "APPROVE", comment: null, date: d("2026-08-10") }, F);

  const piC = await createPi({ projectId: p1.id, projectCategoryId: await pc(p1.id, "Civil Work"), subcategoryId: cats["Civil Work"].subs["Flooring"], piNumber: "PI/PUN/26/002", piDate: d("2026-08-05"), amount: "40000", description: "Flooring repair", startDate: d("2026-08-05"), submissionDate: null, approvalDate: null, completionDate: null }, T);
  await piAction(piC.id, { action: "SUBMIT", comment: null, date: d("2026-08-05") }, T);
  await piAction(piC.id, { action: "APPROVE", comment: null, date: d("2026-08-07") }, F);
  const { po: poC } = await createPo({ piId: piC.id, poNumber: "PO/PUN/26/102", poDate: d("2026-08-09"), vendorName: "Shree Constructions", amount: "30000", gstAmount: null, description: null, startDate: null, submissionDate: null, approvalDate: null, completionDate: null }, T);

  const mkInv = async (num: string, po: string, vendor: string, total: number, date: string) =>
    (await createInvoice({ poIds: [po], invoiceNumber: num, invoiceDate: d(date), vendorName: vendor, ...gst18(total), remarks: null, startDate: d(date), submissionDate: null, approvalDate: null, completionDate: null }, T)).invoice;

  const inv1 = await mkInv("INV001", poE.id, "Sparkline Electricals Pvt Ltd", 100000, "2026-09-01");
  const inv2 = await mkInv("INV002", poE.id, "Sparkline Electricals Pvt Ltd", 50000, "2026-09-15");
  const inv3 = await mkInv("INV003", poE.id, "Sparkline Electricals Pvt Ltd", 75000, "2026-10-01");
  const inv4 = await mkInv("INV004", poC.id, "Shree Constructions", 25000, "2026-10-05");
  for (const inv of [inv1, inv2, inv3, inv4]) await invoiceAction(inv.id, { action: "SUBMIT", comment: null, date: inv.invoiceDate }, T);
  // Finance verifies matches, then approves INV001 & INV003, rejects INV004; INV002 stays pending.
  for (const inv of [inv1, inv3]) {
    await prisma.taxInvoice.update({ where: { id: inv.id }, data: { matchStatus: "MATCHED", matchVerifiedAt: new Date(), matchVerifiedById: finance.id } });
    await invoiceAction(inv.id, { action: "APPROVE", comment: "Matched with PO; work verified on site", date: d("2026-10-10") }, F);
  }
  await invoiceAction(inv4.id, { action: "REJECT", comment: "Invoice raised against wrong scope", date: null }, F);
  await addPayment(inv1.id, { amount: "100000.00", paymentDate: d("2026-10-20"), referenceNumber: "UTR2026102012345", mode: "NEFT", remarks: null }, F);
  await addPayment(inv3.id, { amount: "40000.00", paymentDate: d("2026-10-25"), referenceNumber: "UTR2026102598765", mode: "RTGS", remarks: "First tranche" }, F);

  // ---- Project 2: Mumbai - multi-PO invoice + draft items
  const p2 = await createProject(
    { name: "Mumbai Andheri Refurbishment", storeId: mumbai.id, formatId: mall.id, startDate: d("2026-09-15"), description: null, budget: "1200000", ownerId: team.id, status: "ONGOING", categoryIds: [cats["HVAC"].id, cats["IT & Networking"].id] },
    T,
  );
  const piH = await createPi({ projectId: p2.id, projectCategoryId: await pc(p2.id, "HVAC"), subcategoryId: cats.HVAC.subs["Air Conditioning Units"], piNumber: "PI/MUM/26/014", piDate: d("2026-09-20"), amount: "600000", description: null, startDate: null, submissionDate: null, approvalDate: null, completionDate: null }, T);
  await piAction(piH.id, { action: "SUBMIT", comment: null, date: d("2026-09-21") }, T);
  await piAction(piH.id, { action: "APPROVE", comment: null, date: d("2026-09-23") }, F);
  const { po: poH1 } = await createPo({ piId: piH.id, poNumber: "PO/MUM/26/301", poDate: d("2026-09-25"), vendorName: "CoolAir Systems LLP", amount: "350000", gstAmount: "53389.83", description: "AC units", startDate: null, submissionDate: null, approvalDate: null, completionDate: null }, T);
  const { po: poH2 } = await createPo({ piId: piH.id, poNumber: "PO/MUM/26/302", poDate: d("2026-09-25"), vendorName: "CoolAir Systems LLP", amount: "150000", gstAmount: "22881.36", description: "Installation", startDate: null, submissionDate: null, approvalDate: null, completionDate: null }, T);
  // Advance paid against the AC-units PO before the invoice arrived (adjust it from the invoice page once approved).
  await poAction(poH1.id, { action: "SUBMIT", comment: null, date: d("2026-09-26") }, T);
  await poAction(poH1.id, { action: "APPROVE", comment: null, date: d("2026-09-27") }, F);
  await addAdvance(poH1.id, { amount: "100000.00", paymentDate: d("2026-09-30"), referenceNumber: "UTR2026093011111", mode: "RTGS", remarks: "30% mobilisation advance" }, F);
  const multi = await createInvoice(
    { poIds: [poH1.id, poH2.id], allocations: { [poH1.id]: "300000", [poH2.id]: "100000" }, invoiceNumber: "CAS/2026/0457", invoiceDate: d("2026-11-02"), vendorName: "CoolAir Systems LLP", ...gst18(400000), remarks: "Supply + installation, part 1", startDate: null, submissionDate: null, approvalDate: null, completionDate: null },
    T,
  );
  await invoiceAction(multi.invoice.id, { action: "SUBMIT", comment: null, date: d("2026-11-03") }, T);

  await createPi({ projectId: p2.id, projectCategoryId: await pc(p2.id, "IT & Networking"), subcategoryId: cats["IT & Networking"].subs["CCTV"], piNumber: "PI/MUM/26/015", piDate: d("2026-10-01"), amount: "85000", description: "CCTV upgrade", startDate: null, submissionDate: null, approvalDate: null, completionDate: null }, T);

  // ---- Project 3: Bengaluru - planned, no transactions
  await createProject({ name: "Bengaluru Indiranagar New Store", storeId: blr.id, formatId: highStreet.id, startDate: d("2027-01-10"), description: "Planned launch Q1 2027", budget: "1800000", ownerId: admin.id, status: "PLANNED", categoryIds: Object.values(cats).map((c) => c.id) }, { id: admin.id, role: "ADMIN" });

  console.log(`Seed complete. Sign in with any of these (password: ${PASSWORD}):
  admin@example.com       (Admin)
  project@example.com     (Project Team)
  finance@example.com     (Finance Team)
  management@example.com  (Management)`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
