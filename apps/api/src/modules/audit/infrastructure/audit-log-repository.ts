import { and, count, desc, eq, gte, ilike, lt, or } from 'drizzle-orm';
import { tables } from '@bms/database';
import { likePattern } from '../../../shared/response';
import { TenantRepository } from '../../../shared/repository';

export interface AuditLogFilter { entityType?: string; actorUserId?: string; since?: Date; before?: Date; search?: string; limit: number; offset: number }

/** Read side of the audit trail (writes go through shared/audit). */
export class AuditLogRepository extends TenantRepository {
  async list(f: AuditLogFilter) {
    const a = tables.auditLogs;
    const where = and(
      eq(a.organizationId, this.organizationId),
      f.entityType ? eq(a.entityType, f.entityType) : undefined,
      f.actorUserId ? eq(a.actorUserId, f.actorUserId) : undefined,
      f.since ? gte(a.createdAt, f.since) : undefined,
      f.before ? lt(a.createdAt, f.before) : undefined,
      f.search ? or(ilike(a.summary, likePattern(f.search)), ilike(a.action, likePattern(f.search))) : undefined,
    );
    const [rows, totals] = await Promise.all([
      this.db
        .select({ log: a, actorName: tables.user.name, actorEmail: tables.user.email })
        .from(a)
        .leftJoin(tables.user, eq(tables.user.id, a.actorUserId))
        .where(where)
        .orderBy(desc(a.createdAt))
        .limit(f.limit)
        .offset(f.offset),
      this.db.select({ total: count() }).from(a).where(where),
    ]);
    return { rows: rows.map((r) => ({ ...r.log, actorName: r.actorName, actorEmail: r.actorEmail })), total: totals[0]?.total ?? 0 };
  }
}
