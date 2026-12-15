import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../../models/index.js";
import { auditLogs } from "../../models/index.js";

export type DbExecutor = NodePgDatabase<typeof schema>;

export interface AuditLogInput {
  schoolId: string;
  performedBy: string | null;
  action: string;
  entityType: string;
  entityId: string;
  oldValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  reason?: string | null;
}

/**
 * Appends an immutable entry to audit_logs using the active DB or transaction.
 */
export async function recordAuditLog(
  executor: DbExecutor,
  input: AuditLogInput,
): Promise<void> {
  await executor.insert(auditLogs).values({
    schoolId: input.schoolId,
    performedBy: input.performedBy,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    oldValue: input.oldValue ?? null,
    newValue: input.newValue ?? null,
    reason: input.reason ?? null,
  });
}
