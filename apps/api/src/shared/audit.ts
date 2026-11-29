import { tables, type DbExecutor } from '@bms/database';
import type { ServiceScope } from './context';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  changes?: Record<string, unknown> | null;
}

/** Writes an append-only audit record inside the caller's transaction. */
export async function audit(executor: DbExecutor, scope: Pick<ServiceScope, 'tenant' | 'meta'>, entry: AuditEntry): Promise<void> {
  await executor.insert(tables.auditLogs).values({
    organizationId: scope.tenant.organizationId,
    actorUserId: scope.tenant.userId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    summary: entry.summary,
    changes: entry.changes ?? null,
    ipAddress: scope.meta.ipAddress,
    userAgent: scope.meta.userAgent,
    requestId: scope.meta.requestId,
  });
}

/** Shallow diff for audit "changes" payloads. */
export function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(after)) {
    if (v !== undefined && JSON.stringify(before[k]) !== JSON.stringify(v)) out[k] = { from: before[k], to: v };
  }
  return out;
}
