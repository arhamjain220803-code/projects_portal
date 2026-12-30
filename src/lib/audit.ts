import type { Tx } from "./db";

function snapshot(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  // Decimals and Dates serialise via toJSON.
  return JSON.stringify(value);
}

/** Write an audit entry. Call inside the same transaction as the change it records. */
export async function audit(
  tx: Tx,
  entry: {
    userId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    projectId?: string | null;
    before?: unknown;
    after?: unknown;
  },
) {
  await tx.auditLog.create({
    data: {
      userId: entry.userId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      projectId: entry.projectId ?? null,
      before: snapshot(entry.before),
      after: snapshot(entry.after),
    },
  });
}
