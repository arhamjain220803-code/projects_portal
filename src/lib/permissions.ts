import type { Role } from "./constants";

// RBAC matrix per PRD §14. Keep all authorisation decisions here.
export const PERMISSIONS = {
  "project:view": ["ADMIN", "PROJECT_TEAM", "FINANCE", "MANAGEMENT"],
  "project:write": ["ADMIN", "PROJECT_TEAM"],
  "category:write": ["ADMIN", "PROJECT_TEAM"],
  "master:write": ["ADMIN"], // stores, formats, settings
  "user:manage": ["ADMIN"],
  "txn:write": ["ADMIN", "PROJECT_TEAM"], // create/edit PI, PO, invoice; upload docs
  "txn:approve": ["ADMIN", "FINANCE"], // approve/reject PI & PO (see CLARIFICATIONS #6)
  "invoice:approve": ["ADMIN", "FINANCE"],
  "match:run": ["ADMIN", "PROJECT_TEAM", "FINANCE"],
  "match:verify": ["ADMIN", "FINANCE"],
  "payment:write": ["ADMIN", "FINANCE"],
  "email:link": ["ADMIN", "PROJECT_TEAM", "FINANCE"],
  "email:verify": ["ADMIN", "FINANCE"],
  "report:export": ["ADMIN", "PROJECT_TEAM", "FINANCE", "MANAGEMENT"],
  "audit:view": ["ADMIN", "FINANCE", "MANAGEMENT", "PROJECT_TEAM"],
  "record:delete": ["ADMIN"], // permanent deletion (src/services/deletion.ts)
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | string | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[permission] as readonly string[]).includes(role);
}
