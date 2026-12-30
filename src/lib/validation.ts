import { z } from "zod";
import {
  CAPEX_BASES,
  DOC_STATUSES,
  EMAIL_VERIFICATION_STATUSES,
  INVOICE_APPROVAL_STATUSES,
  MATCH_STATUSES,
  PAYMENT_MODES,
  PAYMENT_STATUSES,
  PROJECT_STATUSES,
  ROLES,
} from "./constants";

// ---- primitives
const trimmed = (max = 200) => z.string().trim().min(1, "is required").max(max);
const optText = (max = 2000) =>
  z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));

/** Money: accepts number or numeric string, max 2dp, non-negative. Kept as string to preserve precision. */
export const moneyField = z
  .union([z.number(), z.string()])
  .transform((v) => String(v).replace(/,/g, "").trim())
  .refine((v) => /^\d{1,13}(\.\d{1,2})?$/.test(v), "must be a non-negative amount with up to 2 decimals");
const optMoney = z
  .union([z.number(), z.string(), z.null(), z.undefined()])
  .transform((v) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).replace(/,/g, "").trim()))
  .refine((v) => v === null || /^\d{1,13}(\.\d{1,2})?$/.test(v), "must be a non-negative amount with up to 2 decimals");

/** Date: accepts YYYY-MM-DD or ISO string. */
export const dateField = z.coerce.date({ invalid_type_error: "must be a valid date" });
const optDate = z
  .union([z.string(), z.date(), z.null(), z.undefined()])
  .transform((v, ctx) => {
    if (v === null || v === undefined || v === "") return null;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "must be a valid date" });
      return z.NEVER;
    }
    return d;
  });

const id = z.string().trim().min(1, "is required");
const optId = z.string().trim().optional().nullable().transform((v) => (v ? v : null));

// ---- auth / users
export const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

export const userCreateSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: trimmed(120),
  role: z.enum(ROLES),
  password: z.string().min(8, "must be at least 8 characters"),
});
export const userUpdateSchema = z.object({
  name: trimmed(120).optional(),
  role: z.enum(ROLES).optional(),
  active: z.boolean().optional(),
  password: z.string().min(8, "must be at least 8 characters").optional(),
});

// ---- masters
export const storeSchema = z.object({
  code: trimmed(30).transform((v) => v.toUpperCase()),
  name: trimmed(120),
  city: optText(80),
  state: optText(80),
  address: optText(300),
  active: z.boolean().optional(),
});
export const formatSchema = z.object({ name: trimmed(80), description: optText(300), active: z.boolean().optional() });
export const categorySchema = z.object({
  name: trimmed(80),
  description: optText(300),
  sortOrder: z.coerce.number().int().optional(),
  active: z.boolean().optional(),
});
export const subcategorySchema = z.object({ categoryId: id, name: trimmed(80), active: z.boolean().optional() });
export const settingsSchema = z.object({ capexBasis: z.enum(CAPEX_BASES) });

// ---- projects
export const projectSchema = z.object({
  name: trimmed(150),
  storeId: id,
  formatId: optId,
  startDate: dateField,
  description: optText(),
  budget: optMoney,
  ownerId: optId,
  status: z.enum(PROJECT_STATUSES).default("PLANNED"),
  categoryIds: z.array(z.string()).optional(),
});
export const projectUpdateSchema = projectSchema.partial().omit({ categoryIds: true });
export const projectCategorySchema = z.object({ categoryId: id, budget: optMoney });

// ---- lifecycle dates shared by PI / PO / invoice
const lifecycleDates = {
  startDate: optDate,
  submissionDate: optDate,
  approvalDate: optDate,
  completionDate: optDate,
};

// ---- PI
export const piSchema = z.object({
  projectId: id,
  projectCategoryId: id,
  subcategoryId: id,
  piNumber: trimmed(60),
  piDate: dateField,
  amount: moneyField,
  description: optText(),
  ...lifecycleDates,
});
export const piUpdateSchema = piSchema.omit({ projectId: true }).partial();

// ---- PO
export const poSchema = z.object({
  piId: id,
  poNumber: trimmed(60),
  poDate: dateField,
  vendorName: trimmed(200),
  amount: moneyField,
  gstAmount: optMoney,
  description: optText(),
  ...lifecycleDates,
});
export const poUpdateSchema = poSchema.omit({ piId: true }).partial();

export const statusActionSchema = z.object({
  action: z.enum(["SUBMIT", "APPROVE", "REJECT", "COMPLETE", "CANCEL", "REOPEN"]),
  comment: optText(1000),
  date: optDate, // business date of the action; defaults to now
});

// ---- invoice
export const invoiceSchema = z.object({
  poIds: z.array(z.string().min(1)).min(1, "link the invoice to at least one PO"),
  allocations: z.record(z.string(), optMoney).optional(),
  invoiceNumber: trimmed(60),
  invoiceDate: dateField,
  vendorName: trimmed(200),
  taxableAmount: moneyField,
  gstAmount: moneyField,
  totalAmount: moneyField,
  remarks: optText(),
  ...lifecycleDates,
});
export const invoiceUpdateSchema = invoiceSchema.omit({ poIds: true, allocations: true }).partial();

export const invoiceActionSchema = z.object({
  action: z.enum(["SUBMIT", "APPROVE", "REJECT", "DISPUTE", "REVOKE", "COMPLETE"]),
  comment: optText(1000),
  date: optDate,
});

export const matchVerifySchema = z.object({ status: z.enum(MATCH_STATUSES), comment: optText(1000) });

// ---- payments
export const paymentSchema = z.object({
  amount: moneyField.refine((v) => Number(v) > 0, "must be greater than zero"),
  paymentDate: dateField,
  referenceNumber: trimmed(80),
  mode: z.enum(PAYMENT_MODES),
  remarks: optText(1000),
});
export const advanceAdjustSchema = z.object({
  advanceId: trimmed(40),
  amount: moneyField.refine((v) => Number(v) > 0, "must be greater than zero"),
  adjustmentDate: dateField,
  remarks: optText(1000),
});
export const paymentHoldSchema = z.object({ onHold: z.boolean(), remarks: optText(1000) });

// ---- emails
export const emailLinkSchema = z
  .object({
    projectId: id,
    piId: optId,
    poId: optId,
    invoiceId: optId,
    source: z.enum(["MANUAL", "OUTLOOK"]).default("MANUAL"),
    externalMessageId: optText(500),
    subject: trimmed(500),
    sender: trimmed(300),
    recipients: trimmed(2000),
    emailDate: dateField,
    attachments: z.array(z.object({ name: z.string(), size: z.number().optional() })).optional(),
    webLink: z.string().trim().url().optional().nullable().or(z.literal("").transform(() => null)),
  });
export const emailVerifySchema = z.object({ status: z.enum(EMAIL_VERIFICATION_STATUSES) });

// ---- filters (dashboard / reports)
export const filterSchema = z.object({
  storeId: optId,
  projectId: optId,
  status: z.enum(PROJECT_STATUSES).optional().nullable().or(z.literal("").transform(() => null)),
  startFrom: optDate,
  startTo: optDate,
  categoryId: optId,
  subcategoryId: optId,
  approvalStatus: z.enum(INVOICE_APPROVAL_STATUSES).optional().nullable().or(z.literal("").transform(() => null)),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional().nullable().or(z.literal("").transform(() => null)),
  search: optText(100),
});
export type Filters = z.infer<typeof filterSchema>;

export function parseFilters(params: URLSearchParams | Record<string, string | string[] | undefined>): Filters {
  const obj: Record<string, string> = {};
  if (params instanceof URLSearchParams) params.forEach((v, k) => (obj[k] = v));
  else for (const [k, v] of Object.entries(params)) if (typeof v === "string") obj[k] = v;
  return filterSchema.parse(obj);
}

export { DOC_STATUSES };
