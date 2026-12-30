/**
 * PI / PO lifecycle state machine. Each action moves the document to a new status and
 * stamps the matching date (submission / approval / completion) at document level.
 */
import { badRequest, forbidden } from "@/lib/errors";
import { can } from "@/lib/permissions";

export type DocAction = "SUBMIT" | "APPROVE" | "REJECT" | "COMPLETE" | "CANCEL" | "REOPEN";

export const DOC_TRANSITIONS: Record<DocAction, { from: string[]; to: string }> = {
  SUBMIT: { from: ["DRAFT"], to: "SUBMITTED" },
  APPROVE: { from: ["SUBMITTED"], to: "APPROVED" },
  REJECT: { from: ["SUBMITTED"], to: "REJECTED" },
  COMPLETE: { from: ["APPROVED"], to: "COMPLETED" },
  CANCEL: { from: ["DRAFT", "SUBMITTED", "REJECTED", "APPROVED"], to: "CANCELLED" },
  REOPEN: { from: ["REJECTED", "CANCELLED"], to: "DRAFT" },
};

export function planDocTransition(
  current: { status: string; submissionDate: Date | null; approvalDate: Date | null; completionDate: Date | null },
  action: DocAction,
  actor: { id: string; role: string },
  opts: { comment?: string | null; date?: Date | null } = {},
) {
  const t = DOC_TRANSITIONS[action];
  if (!t.from.includes(current.status)) {
    throw badRequest(`Cannot ${action.toLowerCase()} a document in status ${current.status}`);
  }
  if ((action === "APPROVE" || action === "REJECT") && !can(actor.role, "txn:approve")) throw forbidden("Only Finance or Admin can approve or reject");
  if (!can(actor.role, "txn:write") && !can(actor.role, "txn:approve")) throw forbidden();
  if ((action === "REJECT" || action === "CANCEL") && !opts.comment) throw badRequest("A comment is required to reject or cancel");

  const at = opts.date ?? new Date();
  const data: Record<string, unknown> = { status: t.to };
  if (action === "SUBMIT") {
    data.submissionDate = current.submissionDate ?? at;
    data.submittedById = actor.id;
  }
  if (action === "APPROVE") {
    data.approvalDate = at;
    data.approvedById = actor.id;
  }
  if (action === "COMPLETE") data.completionDate = current.completionDate ?? at;
  if (action === "REOPEN") {
    data.approvalDate = null;
    data.approvedById = null;
  }
  return { to: t.to, data };
}
