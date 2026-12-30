// Single source of truth for enumerated values (SQLite has no native enums).

export const ROLES = ["ADMIN", "PROJECT_TEAM", "FINANCE", "MANAGEMENT"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: "Admin",
  PROJECT_TEAM: "Project Team",
  FINANCE: "Finance Team",
  MANAGEMENT: "Management",
};

export const PROJECT_STATUSES = ["PLANNED", "ONGOING", "ON_HOLD", "COMPLETED", "CANCELLED"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

// PI and PO share a lifecycle.
export const DOC_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "COMPLETED", "CANCELLED"] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export const INVOICE_APPROVAL_STATUSES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "DISPUTED"] as const;
export type InvoiceApprovalStatus = (typeof INVOICE_APPROVAL_STATUSES)[number];

export const MATCH_STATUSES = ["PENDING_VERIFICATION", "MATCHED", "PARTIALLY_MATCHED", "MISMATCH"] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const PAYMENT_STATUSES = ["PENDING", "PARTIALLY_PAID", "PAID", "ON_HOLD"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_MODES = ["NEFT", "RTGS", "IMPS", "CHEQUE", "UPI", "OTHER"] as const;

/** INVOICE: paid against a tax invoice. ADVANCE: paid against a PO before invoicing.
 *  ADVANCE_ADJUSTMENT: part of a PO advance applied to an invoice (counts as paid on that invoice). */
export const PAYMENT_KINDS = ["INVOICE", "ADVANCE", "ADVANCE_ADJUSTMENT"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
export const PAYMENT_KIND_LABELS: Record<PaymentKind, string> = {
  INVOICE: "Invoice payment",
  ADVANCE: "PO advance",
  ADVANCE_ADJUSTMENT: "Advance adjusted",
};
/** PO statuses on which an advance may be paid (see docs/CLARIFICATIONS.md #20). */
export const ADVANCE_PO_STATUSES = ["APPROVED", "COMPLETED"] as const;

export const EMAIL_VERIFICATION_STATUSES = ["UNVERIFIED", "VERIFIED", "REJECTED"] as const;

export const DOC_TYPES = ["PI", "PO", "INVOICE", "EMAIL", "OTHER"] as const;

export const STATUS_LABELS: Record<string, string> = {
  PLANNED: "Planned",
  ONGOING: "Ongoing",
  ON_HOLD: "On Hold",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  DRAFT: "Draft",
  SUBMITTED: "Pending Approval",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  DISPUTED: "Disputed",
  PENDING_VERIFICATION: "Pending Verification",
  MATCHED: "Matched",
  PARTIALLY_MATCHED: "Partially Matched",
  MISMATCH: "Mismatch",
  PENDING: "Pending",
  PARTIALLY_PAID: "Partially Paid",
  PAID: "Paid",
  UNVERIFIED: "Unverified",
  VERIFIED: "Verified",
};

// Colour coding per PRD §15: green approved/completed, yellow pending, red rejected/mismatch, blue in progress.
export type Tone = "green" | "yellow" | "red" | "blue" | "gray";
export const STATUS_TONES: Record<string, Tone> = {
  APPROVED: "green",
  COMPLETED: "green",
  MATCHED: "green",
  PAID: "green",
  VERIFIED: "green",
  SUBMITTED: "yellow",
  PENDING: "yellow",
  PENDING_VERIFICATION: "yellow",
  PARTIALLY_MATCHED: "yellow",
  PARTIALLY_PAID: "yellow",
  UNVERIFIED: "yellow",
  ON_HOLD: "yellow",
  REJECTED: "red",
  MISMATCH: "red",
  DISPUTED: "red",
  CANCELLED: "gray",
  ONGOING: "blue",
  PLANNED: "blue",
  DRAFT: "gray",
};

// Settings keys (stored in the Setting table, editable by Admin).
export const SETTING_CAPEX_BASIS = "capex.basis"; // "TOTAL" (incl. GST) | "TAXABLE" (excl. GST)
export const CAPEX_BASES = ["TOTAL", "TAXABLE"] as const;
export type CapexBasis = (typeof CAPEX_BASES)[number];
export const DEFAULT_CAPEX_BASIS: CapexBasis = "TOTAL";

// Tolerance (in rupees) for amount comparisons in matching / validation.
export const AMOUNT_TOLERANCE = 1;
