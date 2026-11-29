import { and, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

/** In-app notifications: organization-wide (user_id null) or for one user. */
export class NotificationRepository extends TenantRepository {
  private visibleTo(userId: string) {
    const n = tables.notifications;
    return and(eq(n.organizationId, this.organizationId), or(isNull(n.userId), eq(n.userId, userId)));
  }

  recentFor(userId: string, limit = 50) {
    return this.db.select().from(tables.notifications).where(this.visibleTo(userId)).orderBy(desc(tables.notifications.createdAt)).limit(limit);
  }

  async markRead(id: string) {
    await this.db.update(tables.notifications).set({ readAt: new Date() }).where(and(eq(tables.notifications.id, id), eq(tables.notifications.organizationId, this.organizationId)));
  }

  async markAllRead(userId: string) {
    await this.db.update(tables.notifications).set({ readAt: sql`now()` }).where(and(this.visibleTo(userId), isNull(tables.notifications.readAt)));
  }
}
