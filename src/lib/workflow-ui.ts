import type { WorkflowAction } from "@/components/Actions";
import { can } from "./permissions";

/** Which PI/PO workflow buttons to show for a given status and role. */
export function docActions(status: string, role: string): WorkflowAction[] {
  const w = can(role, "txn:write");
  const a = can(role, "txn:approve");
  const out: WorkflowAction[] = [];
  if (status === "DRAFT" && w) out.push({ action: "SUBMIT", label: "Submit for approval", withDate: true });
  if (status === "SUBMITTED" && a) {
    out.push({ action: "APPROVE", label: "Approve", style: "success", withDate: true, comment: "optional" });
    out.push({ action: "REJECT", label: "Reject", style: "danger", comment: "required" });
  }
  if (status === "APPROVED" && (w || a)) out.push({ action: "COMPLETE", label: "Mark completed", style: "secondary", withDate: true });
  if (["DRAFT", "SUBMITTED", "REJECTED", "APPROVED"].includes(status) && (w || a)) out.push({ action: "CANCEL", label: "Cancel", style: "secondary", comment: "required" });
  if (["REJECTED", "CANCELLED"].includes(status) && w) out.push({ action: "REOPEN", label: "Reopen as draft", style: "secondary" });
  return out;
}

/** Invoice workflow buttons. */
export function invoiceActions(status: string, matchStatus: string, role: string): WorkflowAction[] {
  const w = can(role, "txn:write");
  const a = can(role, "invoice:approve");
  const out: WorkflowAction[] = [];
  if (["DRAFT", "REJECTED", "DISPUTED"].includes(status) && w) out.push({ action: "SUBMIT", label: "Submit for approval", withDate: true });
  if (status === "SUBMITTED" && a) {
    out.push({
      action: "APPROVE",
      label: "Approve invoice",
      style: "success",
      withDate: true,
      comment: matchStatus === "MATCHED" ? "optional" : "required",
    });
    out.push({ action: "DISPUTE", label: "Mark disputed", style: "secondary", comment: "required" });
  }
  if (["SUBMITTED", "DISPUTED"].includes(status) && a) out.push({ action: "REJECT", label: "Reject", style: "danger", comment: "required" });
  if (status === "APPROVED" && a) {
    out.push({ action: "COMPLETE", label: "Set completion date", style: "secondary", withDate: true });
    out.push({ action: "REVOKE", label: "Revoke approval", style: "danger", comment: "required" });
  }
  return out;
}
