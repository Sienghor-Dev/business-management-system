import type { DbExecutor } from '@bms/database';
import { ConflictError, NotFoundError } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { GroupRepository } from '../infrastructure/group-repository';
import { CrmRepository } from '../infrastructure/crm-repository';

/**
 * Customer groups (free with customer profiles): named lists such as VIP or Wholesale, to find customers and
 * to send them a Telegram message together. A customer can be in several groups.
 */
export class CustomerGroupService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new GroupRepository(db, this.scope.tenant.organizationId);
  }

  list() {
    return this.repo().list();
  }

  private async get(id: string, db?: DbExecutor) {
    const g = await this.repo(db).find(id);
    if (!g) throw new NotFoundError('Customer group');
    return g;
  }

  async create(input: { name: string; description?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      if (await this.repo(tx).findByName(input.name)) throw new ConflictError(`There is already a group called "${input.name}"`);
      const g = await this.repo(tx).insert({ name: input.name, description: input.description ?? null });
      await audit(tx, this.scope, { action: 'customer_group.created', entityType: 'customer_group', entityId: g.id, summary: `Customer group "${g.name}" created` });
      return g;
    });
  }

  async update(id: string, input: { name: string; description?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const before = await this.get(id, tx);
      if (await this.repo(tx).findByName(input.name, id)) throw new ConflictError(`There is already a group called "${input.name}"`);
      const g = await this.repo(tx).update(id, { name: input.name, description: input.description ?? null });
      await audit(tx, this.scope, { action: 'customer_group.updated', entityType: 'customer_group', entityId: id, summary: `Customer group "${before.name}" changed${before.name !== g.name ? ` to "${g.name}"` : ''}` });
      return g;
    });
  }

  /** The customers stay; only the group goes. */
  async remove(id: string) {
    await this.scope.db.transaction(async (tx) => {
      const g = await this.get(id, tx);
      await this.repo(tx).remove(id);
      await audit(tx, this.scope, { action: 'customer_group.deleted', entityType: 'customer_group', entityId: id, summary: `Customer group "${g.name}" deleted` });
    });
    return { id };
  }

  async addMembers(id: string, customerIds: string[]) {
    return this.scope.db.transaction(async (tx) => {
      const g = await this.get(id, tx);
      const own = await this.repo(tx).ownCustomers([...new Set(customerIds)]);
      if (own.length < new Set(customerIds).size) throw new NotFoundError('Customer');
      const added = await this.repo(tx).addMembers(id, own);
      if (added) await audit(tx, this.scope, { action: 'customer_group.members_added', entityType: 'customer_group', entityId: id, summary: `${added} customer${added === 1 ? '' : 's'} added to "${g.name}"` });
      return { added };
    });
  }

  async removeMembers(id: string, customerIds: string[]) {
    return this.scope.db.transaction(async (tx) => {
      const g = await this.get(id, tx);
      const removed = await this.repo(tx).removeMembers(id, [...new Set(customerIds)]);
      if (removed) await audit(tx, this.scope, { action: 'customer_group.members_removed', entityType: 'customer_group', entityId: id, summary: `${removed} customer${removed === 1 ? '' : 's'} taken out of "${g.name}"` });
      return { removed };
    });
  }

  groupsOf(customerId: string) {
    return this.repo().groupsOf(customerId);
  }

  /** Put a customer in exactly these groups (from their profile). */
  async setGroupsOf(customerId: string, groupIds: string[]) {
    return this.scope.db.transaction(async (tx) => {
      const customer = await new CrmRepository(tx, this.scope.tenant.organizationId).find(customerId);
      if (!customer) throw new NotFoundError('Customer');
      const ids = [...new Set(groupIds)];
      if ((await this.repo(tx).ownGroups(ids)).length < ids.length) throw new NotFoundError('Customer group');
      await this.repo(tx).setGroupsOf(customerId, ids);
      const groups = await this.repo(tx).groupsOf(customerId);
      await audit(tx, this.scope, { action: 'customer.groups_changed', entityType: 'customer', entityId: customerId, summary: `"${customer.name}" is in ${groups.length ? groups.map((g) => `"${g.name}"`).join(', ') : 'no groups'}` });
      return groups;
    });
  }
}
