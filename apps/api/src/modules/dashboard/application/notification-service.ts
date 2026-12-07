import { can, type ServiceScope } from '../../../shared/context';
import { NotificationRepository } from '../infrastructure/notification-repository';

export class NotificationService {
  constructor(private readonly scope: ServiceScope) {}
  private get repo() {
    return new NotificationRepository(this.scope.db, this.scope.tenant.organizationId);
  }

  async list() {
    const t = this.scope.tenant;
    const rows = await this.repo.recentFor(t.userId);
    // Low-stock alerts are only relevant to people who can see stock; offline reviews to those who review them.
    const visible = rows.filter((r) => (r.type !== 'low_stock' || can(t, 'stock.view')) && (r.type !== 'offline_review' || can(t, 'sales.offline_review')));
    return { rows: visible, unread: visible.filter((r) => !r.readAt).length };
  }

  markRead(id: string) {
    return this.repo.markRead(id);
  }

  markAllRead() {
    return this.repo.markAllRead(this.scope.tenant.userId);
  }
}
